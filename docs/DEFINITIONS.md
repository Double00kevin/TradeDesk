# TradeDesk's own study definitions and defaults (step 11)

**Written October 21, 2026 (Claude, Kevin's direction of October 21). These are TradeDesk's own definitions, written from public descriptions. No vendor formula, parameter set or equivalence is claimed; a familiar name is a comparison reference only. Kevin may change any of them.** Definition set version: `TD_DEFS 1`. A batch that implements a definition gives the study its own version constant, as the [study library](STUDIES.md) does; a change to a calculation here bumps it.

Scope: every PROJECT step-11 row (F08.06/E08, F08.07/E09/E10/E11, F13.03/E15, F13.04/E16, E04, E19, E20, F14.04/E29, E28), the 14 BLOCKED register names, the delegated open decisions and the resource budgets for final acceptance. Contents: [conventions](#conventions) · [flow studies (11a)](#flow) · [context and chart studies (11b)](#context) · [options studies (11c)](#options) · [register names](#register) · [open-decision defaults](#defaults) · [resource budgets](#budgets) · [tape and DOM residuals](#tape-dom-residuals) · [build map](#build-map).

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
- **Drawn.** Chart and heatmap: a horizontal band at the wall price from confirmation to its end, thickness by peak size, label with absorbed ratio and end state. DOM: the row outlined while active. The label's "thr" is the threshold at the wall's newest evaluated second — the current one while it is a candidate or active, the one at its end second once it has ended; the study's bid / ask threshold outputs are those of the newest second before the data clock, never held back by the order feed's reconcile window (October 24).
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

<a id="td-synthetic-iceberg"></a>
### F13.01 / E14 — TD Synthetic Iceberg (new-id replenishment; batch `fix/residuals-hub2`)

- **Purpose.** Flag a price where resting orders are filled out and replaced at once by **new** order ids of a similar size — the pattern a trader-managed ("synthetic") iceberg leaves when each tranche is a new order. Native icebergs (same id refilled, rules v2) stay separate.
- **Inputs.** MBO adds/deletes with order ids and displayed sizes; passive order id on each trade. Without either: silent (never guessed from price levels).
- **Calculation** (hub detector, `server/desk/signals.mjs`, rules v3). Settings (Connection → Signal detection): on/off (**default off**), window W = 0.5 s, size ratio 0.5–2, replacements R = 2, minimum filled 2 (the iceberg setting).
  1. An order is **filled out** when the fills naming it as passive order reach its largest displayed size (data time of that fill).
  2. A **replacement**: the next order **added** at the same side and price is a new id (not seen filled before), added within W of the fill-out, with size in [0.5, 2] × the filled-out order's displayed size. It joins that order's chain; any other add (late, different size, the same id) ends the wait at that price.
  3. The signal is emitted (kind iceberg, `basis: 'synthetic'`, side: bid +1 / ask −1) at the add that makes R replacements; its size is every contract filled across the chain so far, growing with later fills of the chain; detail lists the chain's ids.
- **States.** Confirmed when emitted (C4); grows in place (E19 books each growth once). A correction to a chain print revises it (C6).
- **Why off by default.** Different traders' orders chain the same way: the simulator's random order flow (seed 7, 10 minutes) produced 658 synthetic chains beside 353 native or unclassified iceberg signals. It is a hypothesis to inspect, labelled "synthetic (hypothesis)" in the MBO panel, never "native".
- **Validation.** Bid 5000: order A displays 10; prints naming A as passive 6 + 4 at 0.10 s → filled out. Order B (new id) added at 0.25 s with 10 → replacement 1. B filled 10 at 1.00 s; C added at 1.30 s with 10 → replacement 2 → signal at 1.30 s, size 20, side +1, orders A → B → C. C filled 7 at 2.00 s → size 27. Fail cases: C added at 1.70 s (0.70 s > W) or with 40 (> 2 × 10), or B re-using A's id: no synthetic signal.

<a id="td-liquidity-regime"></a>
### E20 — TD Liquidity Tracker and TD Regime (two named outputs; also the F12.04 regime)

- **Purpose.** Tracker: how much resting liquidity sits near the market now versus normal. Regime: a labelled market state per minute from liquidity, book speed and range.
- **Inputs.** MBP book, heat columns (book speed `e`, spread `s`), tape or 1-minute bars for range. No book (Level 1 stocks): the tracker is unavailable and the regime runs range-only (Active / Normal / Quiet).
- **Tracker calculation.** Each 250 ms sample: depth = displayed size within ±10 ticks of mid, both sides. Depth ratio d = depth ÷ median depth over the trailing 30 min (C8, minimum 10 min). Events: "thin" when d < 0.5 for 5 s, "thick" when d > 1.5 for 5 s.
- **Regime calculation.** Per completed minute: d = median sample depth ÷ trailing 30-min median; u = mean book updates/s ÷ its 30-min median; v = minute high − low ÷ 30-min median of the same; first matching class: **Stressed** d < 0.5 and (u > 2 or v > 2); **Thin** d < 0.7; **Active** u > 1.5 or v > 1.5; **Thick** d > 1.5 and v < 0.75; else **Normal**. Range-only: Active v > 1.5, Quiet v < 0.5, else Normal.
- **States.** A new class becomes the regime only after 2 consecutive completed minutes meet it (confirmed at the end of the second); the forming minute's class is provisional. A gap or session start clears the current regime: it is unknown until a class is confirmed again after the restart (2 consecutive classified minutes since it); the last confirmed regime stays as history ("last confirmed X hh:mm").
- **Invalidation/reset.** Medians restart at session start and gaps (C7); minutes containing a gap are "no data". The trailing medians are over the previous ≤ 30 completed minutes since the last restart — never the current minute or a "no data" minute (the partial minutes either side of a gap included) — need at least 10 of them (else "warming up"), and an even count's median is the mean of the two middle values.
- **Drawn.** Tracker: lower pane line of d with 0.5/1.5 guides. Regime: a coloured strip along the bottom of the chart/heatmap, one cell per completed minute showing the regime in force at that minute — the confirmed regime's colour; a classified minute without a confirmed regime (unconfirmed) in the provisional style of its own class; "warming up" and "no data" minutes in their own styles (HEATMAP#regime) — with the minute's own class in the hover; label in the status bar; DOM header shows the current regime. The label and the DOM line say one state: current (the regime), STALE (market open, no heat column for 5 s before the data clock; range-only: no print for a minute), MARKET CLOSED (the exchange calendar says closed, halted or pre-open at the data clock; no calendar is never closed), NO DATA, WARMING, or UNCONFIRMED — with "last confirmed X hh:mm" whenever not current. Data clock: live, the wall clock; a replay, its position (never elapsed real time), so a paused replay never turns stale and a replay at C shows what live showed at C.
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
- **Inputs and capture (new, part of 11c; store aligned October 22, server-residuals).** Each successful chain fetch the desk already makes (≤ 1 per minute per symbol) is kept in the step-8a capture store, one file per fetch: `runtime/options-chains/<SYMBOL>/<New York date>/<receive ms>.json.gz` (packed chain v1, `server/desk/gex.mjs` ChainStore; the futures ratio used is in `ratios.jsonl` beside it). Each holds the receive time (`capturedAt`, the as-of time), Schwab's chain quote time (`quoteTime`: the underlying's quote time, else the newest contract quote time; null when Schwab sends neither), the underlying price, and per contract expiry, strike, call/put, OI, IV, delta, gamma, multiplier, bid/ask/last/mark, Schwab's contract quote time, volume. Futures-option chains are captured too (≤ 1 per minute per future and source, while a gamma view uses them; never from a replay): `CME-<future>` (the feed's option quotes, Black-76 by TradeDesk) and `SFOP-<future>` (Schwab's futures-option stream, Black-76 by TradeDesk); their strikes are the future's own (no ratio) and they carry bid/ask/last (+ mark for SFOP), no provider quote time. A future without an ETF, or one whose gamma source is options on the future, reads its futures-option captures. Retention 30 days ([D07](../archive/process-2026-11/PROJECT.md#adopted-defaults)). No new data source or spending; nothing before the capture started exists.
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
- **Drawn.** Price-pane band at the cluster price, thickness by score, hover lists members: the band under the pointer names its members with their prices wherever it is drawn over a bar (ahead of the bar's own row tooltip, alone beside the bar's range); the bar details on hover and the Inspector list them too (October 27, looks round 8).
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
| **F08.05 magnitude bands and "Order" input** | (Order unit built in `fix/residuals-hub2` from the per-order feed: [LIVE_PROTOCOL](LIVE_PROTOCOL.md#order-events).) Size ranges stay execution-size filters. The other reading is offered as a **display option** "colour classic delta by magnitude band" (bar coloured by which [min, max) band its \|delta\| falls in; no new arithmetic). **Order input** = net passive-liquidity change per bar: (bid quantity added − bid quantity pulled) − (ask added − ask pulled), fills excluded via passive order ids (MBO); MBP fallback: level-size changes minus traded volume, labelled approximate; size ranges apply to the order size. |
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
| Browser JS heap | main window ≤ 1 GB, each child ≤ 512 MB | measured by the desk itself from the install of the October 27 change (no figure yet): the main window reports its JS heap (its renderer's, shared with its pop-outs; Chrome's `performance.memory`, coarse without `--enable-precise-memory-info`: bucketed values refreshed every several minutes, so repeated identical reports are expected) to the hub once a minute — Diagnostics "Window heap" (used, peak, growth per hour since the connection, against the budget) and one `server.log` line per 30 min; the endurance harness measures per window |
| Memory growth over 6.5 h | post-GC hub heap grows ≤ 10 % (or ≤ 200 MB) from hour 1 to the end; browser windows ≤ 15 % | not measured |
| Data loss | zero dropped durable trades; zero heartbeat-lost bridge exits | Oct 21 exit open |
| Keyframe seek | ≤ 2 s | 0.69–1.30 s |
| Seek in a range already replayed | ≤ 15 s | 9.3–9.4 s |
| Exact reopen with checkpoint | ≤ 10 s | 4.2 s |
| Cold first seek / cold reopen, full day | ≤ 60 s to state and ≤ 90 s including browser delivery | 56.8 s headless; 70–95 s desk |
| Forward seek with delivery to 12/6/3 windows (warmed) | ≤ 20 s | 15.4–15.9 s warmed, 63.5 s cold |

Visible means visible: a window's minute in which it was hidden for over 10 % (minimised, or fully covered — Chrome reports an occluded window as hidden) or drew under 60 % of its median frames per minute (Chrome throttles covered, background or display-off windows without always reporting them) is left out of the frame-time and input-latency figures and reported as throttled minutes; a minute in which every window was throttled is left out of live data latency. A window measured for under half the run gets no frame verdict (`archive/process-2026-11/acceptance-robot/scripts/lib/measure.mjs` `throttledWindows`, October 23).

A budget miss is a defect for the final acceptance wave, not a reason to change the budget without Kevin.

What a desk page keeps per market, and the limits that keep its heap bounded over a session: [HEATMAP retention](HEATMAP.md#retention) (`fix/browser-heap-growth`, October 23).

<a id="hub-watchdog"></a>
### Hub heartbeat watchdog (TradeDesk's own rule, batch `perf/start-and-live-budgets`, October 23; Kevin may change it)
For Full trading-day coverage: the launcher's supervisor already restarts a hub that **exits**; this covers a hub that is still running but **hung** (its event loop no longer runs, so it records nothing and the Rithmic bridge stops itself after 20 s without the hub's heartbeat).
- **Heartbeat.** Every **5 s** the supervisor sends the hub a ping over its IPC channel; the hub answers from its event loop. A hub answers only when its event loop runs, so a busy hub answers late and a hung hub never does.
- **Hung.** A hub that said it answers pings (its `ready` message, `heartbeat: 1`) and has answered **nothing for 60 s** (counted from its `ready` or its last answer). 60 s is three times the bridge's own 20 s limit and 60 times the stall budget: a hub that is only slow (stalls of seconds, GC, a long merge) always answers within it.
- **Action.** The supervisor logs the silence (since when, the last answer, the hub's last heap/RSS figures), ends the hub (SIGKILL / TerminateProcess) and restarts it as after an unexpected exit — 5 / 15 / 60 s, at most 5 restarts an hour — with the restart notice "restarted at HH:MM after the hub stopped answering its heartbeat for N s (ended by the supervisor)" in Diagnostics, and `cause: hung` in supervisor.json.
- **Never ended:** a hub that answers (however late within 60 s); a hub that is stopping (its `stopping` message, a stop file, a signal); a hub before its first `ready`; a hub that does not answer pings at all (an older hub); a hub whose IPC channel has closed.
- **Validation.** Fake hubs on a hand clock: silent for 60 s → ended on that tick and restarted after 5 s; answers 55 s apart for an hour → never ended; each "never ended" case above → no ping-based end. Real Node: a hub whose event loop blocks for good is ended and restarted with the notice; a hub with repeated 1.2 s stalls keeps running (tests/desk-hub-watchdog.test.mjs).

<a id="start-up-order"></a>
### Work order right after a desk start (batch `perf/start-and-live-budgets`, October 23)
Engineering rules, not new budgets (the budgets above stand). Results are unchanged (replay digests identical).
- **Live history merges** (the back-fills of a desk start) run **one at a time, the smallest waiting one next**. A market's live lines wait from its HTE to the end of its merge in every case (that order is what a replay of the recording gives); one at a time, each market waits only for the merges before it and its own, not for all of them.
- **Keyframe reads** (a keyframe seek or a reopen from a keyframe) read each file in one read and decompress it in one output chunk, and decode the instruments in the order their reads finish; the saved-replay list a seek writes before it replies (a few KB) is written synchronously.
- **Stall evidence.** The desk logs every event-loop stall over 1 s (the budget) with what ran during it: named activities, timer jobs that took ≥ 100 ms (flush, heat sampling, alerts, status, gamma tick, recorder flush), source-line bursts that took ≥ 100 ms (with their line count) and the garbage-collection time inside the stall when it is ≥ 100 ms or ≥ a quarter of the stall; `/api/desk/metrics` stall entries carry the same (`running`, `gcMs`).

<a id="day-keyframes"></a>
### Precomputed day keyframes (TradeDesk's own rule, batch `perf/day-keyframes-precompute`, October 24; the PM's design decision; Kevin may change it)
A cold seek of a full, busy recorded day replayed from the range start cannot meet the cold-seek budget (2026-10-23: MNQZ6 alone is 151.7 M lines to 11:58 CT, 174–200 s in one worker). So **the desk precomputes replay keyframes for recorded days**, and a cold open or seek of a recorded day starts from a nearby keyframe instead of the range start (`server/desk/day-keyframes.mjs`).
- **What is built.** For every complete UTC day (complete 15 min after its end) among the newest **3** recorded days, for every recorded instrument of every source (except a range whose session rules depend on live market hours), a background job replays the Replay panel's whole-day range (00:00:00 → 23:59:59.999999 UTC) and writes a keyframe every **30 minutes** of replay time (up to one spacing after the instrument's last message), and seek-indexes every closed segment of the day. The keyframes are the replay workers' own, in the replay's keyframe context (engine version, source, instrument, range start, heat grid, market settings, signal options, exchange calendar): another engine version (v16 → v17) or other settings never use them. Each instrument's run starts at the range start with the replay book warm-up (engine v17, [LIVE_PROTOCOL](LIVE_PROTOCOL.md#replay-book-warmup)): since engine v18 its books are those a replay run through from the latest image holds: carried over from the previous recorded day's set whenever it serves ([the chain](LIVE_PROTOCOL.md#book-warmup-chain)), else from the latest image in the 24 h before. A manifest (`day.json` beside them) lists the day's keyframe times, the seed they were built with, the seeds proven equivalent and where the set's books came from at 00:00 (`books`: image, gap, chain with its keyframe, or none with the reason).
- **Order (book warm-up chain, `fix/book-warmup-chain`).** Days are built oldest first, so a day's set finds the day before it built. A build whose books would need the set of the instrument's previous recorded day while that set does not exist yet waits, and that day is built first — also a day before the window, at most 3 calendar days before its oldest day (after an engine change, or on a desk that had run for days when the job first ran); beyond that bound the set is built with its books cold and its manifest says why. A set whose books started cold for want of a set that now exists is built again (its warm-up's record of what it looked at no longer holds). Status `dayKeyframes.waiting` / `withoutChain`.
- **Seeds.** A replay's markets start from the first recorded message of all its instruments together, so the seed depends on which instruments are opened. A day set is built with its instrument's own first message; for each earlier first message of the day's other instruments the job replays the instrument again from the range start with that seed up to the 5-minute grid time after its first live print and compares the whole market state (value by value, in order; line count, last receive time, next grid time) with its own run. Equal: the same state and the same lines give the same state at every later time, so the set serves replays with that seed. Not equal, or no live print: not used for that seed (the replay takes its earlier path: same results).
- **Use.** A seek or a reopen at a saved position takes the newest keyframe at or before its target that every instrument of the replay has, from a day set or written by a replay before (`DeskService.findKeyframe`). A seek served from a day keyframe is judged against the **cold first seek** budget (kind `day-keyframe`: ≤ 60 s to state, ≤ 90 s delivered), a reopen from one against the cold reopen budget (`reopen-day-keyframe`); the 2 s keyframe-seek budget stays for keyframes a replay of the range wrote.
- **Never in the way.** The job runs in a worker thread (replay, encodes, seek indexes); the desk's event loop does only the planning (tested: no event-loop gap of 100 ms from it). It never runs beside a replay seek, step, open or reopen: its worker is ended at once (its memory goes back for the seek's workers) and it resumes from its last written keyframe 30 s after the last such operation; it pauses (memory kept, no CPU) while a replay plays, a live back-fill merge waits, more than two large snapshots are being built or the hub heap is above 80 % of its budget; it ends when the hub's RSS (its worker counted) passes 90 % of the RSS budget and starts an instrument only when the RSS now plus the instrument's worker estimate fits within 90 %; while a live source is connected it uses at most half of one core. Status: `dayKeyframes` (state, current instrument, done, stops, pauses); `server.log`: one line per instrument built.
- **Disk budget and retention.** Measured on the 2026-10-23 copy (12 instruments, the copy's whole day): **1.24 GB** of day keyframes (MNQZ6 388 MB, NQZ6 219 MB, MESZ6 144 MB, ESZ6 140 MB, the others 21–62 MB); at 15-minute spacing it was 2.8 GB. Budget: the newest 3 complete days' sets, about 3.7 GB for days like it, inside the derived budget (15 % of the recorder's cap, 7.5 GB by default) that all keyframes and seek indexes share. Rule: a day leaving the newest 3 keeps only each set's last keyframe (the next day's chain carries its books over from it; manifest `trimmed`, its other keyframes and the replay-written ones in that folder go; seek indexes and other replay-written keyframes stay under the derived budget); keyframe folders of other engine versions are removed; the derived budget removes oldest days whole first and never thins a day set's keyframes (when thinning the others is not enough, the day goes whole); recordings pruned by retention take their derived files with them.
- **Seek workers by memory.** A parallel seek runs at most as many worker threads as fit the RSS budget (`seekWorkersFor`): an instrument's worker is estimated at 64 MB + 3.5 bytes per recorded line from the range start to the target, the main thread's held results at 0.8 bytes per line, and the largest instruments run together (the seek runs them longest first) within 90 % of 3 GB with the hub's RSS at the start; at least one. Same results with any number of workers.

<a id="tape-dom-residuals"></a>
## Tape and DOM residuals — batch `feat/residuals-tape-dom2` (October 22)

Additive, written before the code (Kevin delegated own definitions to Claude on October 21). Conventions C1–C10 apply. Versions: `TAPEFLOW_VERSION 2` (grouping), `DOM_STUDIES_VERSION 1` (`src/core/domstudies.mjs`).

<a id="td-order-grouping"></a>
### R1 — Order grouping with aggressor order ids (F10.01, F10.05, Big Trades, bubbles)
- **Rule.** An aggressive order = consecutive prints (tape order; cancelled prints skipped, they never split an order) with a **known** aggressor side and the same key: the **aggressor order id** when the print carries one (the browser keeps them for the newest 50,000 **live** prints per market — back-fill rows carry none and do not count toward the 50,000), else the **same source time and side** (the [F10.05](#f10-05) fallback). An id key and a time key never match: an id-less print joins only id-less prints of its time and side, never an id-linked order (partial ids are kept apart, not guessed). The same id on another side is another order. A print without a side is never an order. Each order says which rule made it (`id` / `time`); Time & Sales, the DOM Big Trades footer and the bubbles' status count them.
- **Consecutive only.** The same id resumed after another order's print is a second order (CME sends one order's fills together).
- **Corrections, resets.** Ids are per print index, so a correction (resnapshot) regroups from the corrected tape; a print whose ids were dropped (older than the prints kept) falls back to time + side.
- **Validation.** Prints at one exchange time T, buy: 5 (id A), 3 (A), 4 (B), 2 (no id), 1 (no id); sell 6 (C) at T + 1 ms, sell 2 (C) at T + 2 ms; no side 9 (D) at T + 2 ms. Orders: A 8 (id), B 4 (id), 3 (time), C 8 (id), D a print. Without ids: 15, 6, 2 and the print. Speed in orders at T + 2 ms: 4 (3 without ids). Pass = exact.

<a id="td-execution-structure"></a>
### R2 — TD execution structure (the F10.05 classification)
- **Classes per aggressive order:** *single* (one print), *block* (several prints at one price), *sweep* (prints at ≥ 2 prices); with levels traded, the number of distinct **passive order ids** filled (shown only when every print has one; else "passive ids on n of m prints") and the largest quantity filled from one passive order. Shown in the Time & Sales detail line with the grouping rule.
- These are TradeDesk's structural classes. They are **not** F10.04's four order-linked classes (licensed-data appendix) and say nothing about participants.
- **Validation.** R1's A: block, 1 level, 2 passive orders, largest 5. C: sweep, 2 levels, 2 passive orders, largest 6. The fallback order: block, passive ids not supplied. Pass = exact.

<a id="td-dom-variants"></a>
### R3–R5 — DOM variants of POC Dynamic, Session Imbalance and Volume Swing (DOM adaptation of the chart definitions)
- **POC Dynamic (DOM)** — column `POC`. The chart's [Dynamic POC](STUDIES.md#dynamic-poc) rule (core `finishProfile`: most volume, ties → lower price; value area grown by pairs, default 70 %) on the DOM's own profile: the tape's prints from the DOM session start (or its RTH segment, setting), cancelled ones out, no-side ones in. *Adaptation:* the ladder marks `POC`, `VAH`, `VAL` (developing, provisional) and up to three earlier POCs `p1`–`p3` from the **path**: at the end of each data-clock minute, the POC of every print placed before it, kept when it differs from the previous entry (final once the clock passes the minute end). Validation: 14:00 only 20000 (700) → POC 20000; by 14:02 rows 700 / 1,457 / 620 / 510 → POC 20001, VAH 20003, VAL 20001 (2,587 ≥ 70 % of 3,287), path 14:01:00 → 20000, 14:02:00 → 20001.
- **Session Imbalance (DOM)** — column `S.Imb`. [Session Imbalance](#session-imbalance) (ratio 3, minimum 50, stacked 3, zero opposite skipped) on the DOM session's per-price traded rows: `B` / `S` per row, stacked runs shaded, ratio and no-side contracts in the footer. *Adaptation:* rows come from the tape (no bars); no-side contracts are never compared and are counted apart. Validation: the definition's rows → B at 5001–5003 (stacked), ratio 0.567.
- **Volume Swing (DOM)** — column `V.Swing`. [Volume Swing](#volume-swing) on the DOM's own time bars (default 60 s, setting) of the session, Zig Zag reversal in ticks (default 20, setting). *Adaptation:* the last four legs are written at the price of the swing that ends them, `H` / `L` + leg volume (confirmed), and the developing leg at its extreme so far in lower case with `…` (provisional). Validation: the E04 example (reversal 4) → `L 800` at the b3 low, `h 2…` at the b4 high.

<a id="td-dom-ice-stop"></a>
### R6 — DOM Cumulative Iceberg / Stop strip (E19)
- The [E19 ledger](#td-cumulative-ice-stop) (each signal counted once, increments at the time they became known, corrections rebooked negative and marked) on the DOM's time buckets (default 60 s, last 60 points) from the session start to the data clock; increments known after the data clock are left out. Iceberg line unavailable (stated) without MBO. Label: "inferred, not exchange-confirmed". Validation: the E19 example → iceberg 40, 20, 35; stop −120; one revised bucket.

<a id="td-dom-cvd-filter"></a>
### R7 — DOM CVD size filters
- Settings: unit *each print* or *each aggressive order* (R1 grouping; an order counts in the bucket of its first print), minimum and maximum size (0 = no bound). An order whose total is outside the band counts for nothing; prints without a side count in "(?n)" only (unit order: as a trade of its own). The strip label names the filter. Validation: buy 5 (A), buy 3 (A), sell 12 (B), buy 2 (C), no side 7, minimum 4 → prints −7, orders −4; maximum 10 per print → +10; unknown 7 each time.

<a id="td-book-speed-coverage"></a>
### R8 — Book Speed coverage
- Coverage of the strip's window: 250 ms columns present with a book-update count ÷ window ÷ 250 ms, gaps (breaks of > 2 columns) and, when the data begins inside the window, from when. Validation: 10 s window, 16 + 4 counted columns of 40, one gap, data from 92.0 s → "coverage 50% of 10 s, 1 gap".

<a id="td-dom-spread-smoothing"></a>
### R9 — DOM Spread strip smoothing
- None / EMA (α = 2 ÷ (n + 1), seeded with the first value) / SMA (last n values since the restart, none until n exist) over the 250 ms spread samples; a one-sided sample is empty and does not advance; a break of > 2 columns is a gap after which the smoothing restarts (the chart pane's rule, `smoothSeries`). Current, min, max and mean stay the raw samples'. Validation: 1, 1, 3, one-sided, 5, gap, 3, 1 with EMA 3 → 1, 1, 2, —, 3.5, gap, 3, 2.

<a id="td-treasury-change"></a>
### R10 — Treasury change in 32nds (F11.05)
- For instruments displayed in 32nds (ZT, ZF, ZN, ZB, UB), DOM change columns and the context line in price units use the instrument's own notation (`formatTick`): whole'32nds with a fraction of a 32nd. Ticks and percent are unchanged. Validation (ZN, 1/64): +3 ticks → +0'01.5; −40 → −0'20; +70 → +1'03.

<a id="td-order-filter-incremental"></a>
### R11 — Minimum-order filter without the once-a-second lag (F11.02)
- The browser holds MBO level totals (size, count) but not individual orders. A visible level's orders are read (`level` request) when it has no read, **as soon as its MBO size or order count differs from the values when its last read was answered** (next frame, not the next second), and every 5 s regardless (a change keeping both size and count). A level whose read is stale shows the unfiltered MBO total, dim, until the new read answers — a stale filtered value is never shown. At most 80 levels per pass, one read per level in flight. Validation: bid 20003 = 5, 1, 4, ? (size 10, 4 orders), minimum 4 → 9 in 2 (+?1); an order of 6 joins (16, 5) → the next frame shows 16 (dim) and reads only 20003 → 15 in 3 (+?1).

<a id="td-mbo-swing-pools"></a>
### R12 — Stop Spotter in the MBO panel with swing-point pools
- The [Stop Spotter](#stop-spotter) pools in the MBO panel add confirmed Swing Points (L 2 / R 2) from the bars of a chart in the panel's link group showing the same market (the first such chart): its bar type, bars rebuilt in the panel from the loaded tape. No such chart (or an unlinked panel) → no swing pools, stated. The panel's note names the bar type used and, when the group holds charts of this market with other bar types, lists them ("the first chart of this market in the link group; also linked: 1m"); it re-renders when a linked chart changes or closes. Validation: swing high 20020 (session high 20040), buy sweep 20019 → 20022 of 380 above a p95 of 10 → "swing high" with a linked 1-minute chart; nothing without one.

<a id="td-panel-shortcuts"></a>
### R13 — Keyboard shortcuts for the non-chart panels (F19.04)
- DOM, Time & Sales, order book (MBO), gamma and journal each have an action list with default keys ([SHORTCUTS](SHORTCUTS.md)); a key works only while focus is inside that panel (click it) and not in a text field, list or check box. Keys are customisable per panel (the shortcut list, `?`, → Change keys…): one key per action; a key another action of the panel uses is refused, naming it; Tab, Escape, Enter, Delete, Backspace, Ctrl+Z/Y, Ctrl+C/V/X/A and Ctrl+(Shift+)F6 are reserved. Key names are the chart's (`keyCombo`). No shortcut sends an order. Validation: DOM C recentres, R resets traded at the replay clock, ↑ scrolls and turns follow off, B cycles Auto → MBP → MBO; a key typed in a field does nothing; a saved set {Q: centre} makes Q centre and C do nothing.

<a id="build-map"></a>
## Build map

| Batch | Definitions |
|---|---|
| `feat/own-studies-step11a` (flow; after step 6 DOM/MBO) | F08.06/E08 TD Pace & Pressure · E10 TD Wall · F13.03/E15 TD Reload · F13.04/E16 TD Liquidity Scan · E19 cumulative iceberg/stop · E20 Liquidity Tracker and Regime (F12.04) · Speed of Tape, Speed of Tape (Instant) · Volume/Delta Sprint · Stop Spotter |
| `feat/own-studies-step11b` (context/chart) | F08.07/E09 TD Effort · E11 TD Opening Range Projections · E04 swing-leg profile completion · Auction Gap Tracker · Confluence Identifier · Divergence Detector · FVG Identifier · Gap Detector · Session Imbalance · Shift Candle · Swing Point · Volume Swing · Imbalance Rejector · Inverse Cyber Cycle two-line (or `feat/studies-step5` if it is still open) |
| `feat/own-studies-step11c` (options) | F14.04/E29 TD Hedging Profile · E28 TD GEX Heatmap and the chain-capture store |
| `feat/residuals-tape-dom2` (tape/DOM residuals) | R1 order grouping with ids · R2 execution structure · R3–R5 DOM POC Dynamic / Session Imbalance / Volume Swing · R6 DOM E19 strip · R7 CVD filters · R8 Book Speed coverage · R9 Spread smoothing · R10 treasury 32nds · R11 incremental order filter · R12 MBO swing pools · R13 panel shortcuts |
| Other batches (defaults above) | F08.04, F08.05 → `feat/studies-step5`; F10.05 → `feat/tape-step6a`; F11.06 → `feat/dom-step6b`; F15.04 → `feat/pattern-step7b`; F16.01/F16.03/F16.05 → `feat/journal-step9a`; F18.04 → `feat/sessions-step10b`; budgets → final acceptance wave |

<a id="residuals-pattern2"></a>
## Pattern Builder, alerts and backtest residuals (October 22, `feat/residuals-pattern2`)

TradeDesk's own definitions (Claude, delegated October 21) for the decisions the earlier rules did not give. Each has a validation example; the tests use these numbers. Rule format stays version 1 and costs version 1: every part below is additive, so earlier saved rules and results read the same. General rule for all of them: a rule value at bar *k* uses only data known by bar *k*'s **end** (exclusive: `start + period` for time bars, the next bar's start for every other bar type), never the bar after it, never data in an empty period between two time bars.

<a id="r1-flow-inputs"></a>
### R1. The 11a flow studies as rule and alert inputs (F15.03, E12, F08.08)

- **Which outputs.** Every per-bar output of the ten [flow studies](STUDIES.md#own-flow-studies) is a rule input, read from the same incremental trackers as the chart (`src/core/ownflow.mjs`), **except** the three "newest" outputs, which the trackers keep only as their current value and which therefore have no per-bar history: TD Wall `bidThr` / `askThr` and TD Reload `threshold`. A rule (or alert) naming one of them is refused with that reason.
- **Mapping to bars (rules).** *Sample series* (Pace I/P/r/b, Sprint V/D/medV/medD, Instant instant/p95/peak, Scan B/A/diff/ratio, Tracker d/depth): the last sample at time *t* with start ≤ *t* < end (peak: the highest); none → unknown. *Counts and sums* (Wall `active`, Reload `reloads` / `pulled`, Stop Spotter `runs`): the events inside [start, end); 0 when the tracker covered the bar and nothing happened; unknown where the data did not cover the bar (no heat column applied in the bar for book studies; no recorded print in the bar for tape studies). Wall `active` counts confirmed walls with confirmation time < end that had not ended before the bar's start. *Speed of Tape*: units ÷ (end − start) seconds. *E19*: each change of a signal's size is booked in the first bar whose end is after the time it became known (the 7b booking rule), corrections (shrinks, `revisions`, `withdrawn`) at their own time; increments are always available to rules (the chart's "show increments" setting only affects the drawing).
- **Stop Spotter runs** count in the bar of the sweep when the sweep was known (`at`) before that bar's end, otherwise in the first bar whose end is after `at`. Its size percentile (`p95` and the qualification) uses the session's earlier sweeps **known by that bar's end** (the chart uses every earlier sweep by time).
- **Confirmed / provisional.** Every accepted output is confirmed at its bar's end (Wall candidates are not counted; Stop Spotter outcomes are not inputs). No `prov` choice.
- **Data basis (stated in a Run's flags and the alert log).** Tape studies use the tape's aggressor sides as supplied; book studies are MBP-inferred from the heat columns. Missing data → unavailable with the chart study's reason ("needs tape with aggressor sides …", "needs market depth (book heat columns)"). The browser holds about 30 minutes of 250 ms columns, so in a backtest the book studies (Tracker with `columns: '250ms'`) are unknown before them — said in the flags; the Tracker with `columns: '2s'` covers the session.
- **Validation.** 1-minute bars at 0 s and 120 s (no trade 60–120 s). A Pace sample at 59 s belongs to bar 0; a sample at 90 s belongs to **no** bar (the chart draws it on bar 0); a Stop Spotter run whose sweep is at 00:50 and known at 01:05 counts in the 120 s bar (the first bar ending after 01:05), not in bar 0. Wall confirmed at 00:30 and ended at 01:10: `active` 1 at bars 0 and 1, 0 at bar 2.

<a id="r2-regime-input"></a>
### R2. TD Regime (E20) as a rule input — per-bar causal replay

- **Part** `{ k: 'regime', f, prov? }`; `f`: `stressed`, `thin`, `active`, `thick`, `normal`, `quiet` (1 when the confirmed regime is that class, 0 when it is another class), `d`, `u`, `v` (the ratios of the last completed minute). Settings are the definition's ([E20](#td-liquidity-regime)).
- **Replay.** For each bar end *E* the tracker is advanced with only the 2 s heat columns whose time is **before** *E* and the tape cut at *E*; its evaluation then gives the regime as known at *E*. A minute is complete only once a column at or after its end exists, so the regime confirmed at the end of a minute is first read by the **first bar that ends after that column** (1-minute bars aligned with minutes: the next bar). Nothing is read from a column at or after *E*.
- **Unknown.** Before any regime is confirmed, and after a restart (gap or session start) until a regime is confirmed again; when the last completed minute is "no data" (a gap) for the class outputs; `d`/`u`/`v` when that minute is warming or a gap. Without heat columns the regime runs range-only (Active / Normal / Quiet; `d`, `u` unknown), as the definition says.
- **Provisional** (`prov: true`, class outputs only): the forming minute's provisional class at *E* instead of the confirmed regime.
- **Validation.** Minutes 0–9 depth 2,000, 400 updates/s, range 6 ticks (warming); minutes 10–11 the same (Normal); minutes 12–13 depth 900, 1,000 updates/s, range 8 (d 0.45, u 2.5 → Stressed). 1-minute bars: `normal` unknown at bars ≤ 11, 1 at bars 12 and 13; `stressed` 1 from bar 14; `d` at bar 13 = 0.45.

<a id="r3-ib-input"></a>
### R3. Initial Balance levels as rule and alert inputs (F09.06)

- **Part** `{ k: 'ib', f, p: { session: 'rth' | 'eth', minutes 1–240 (60), multiple 0.01–10 (1) }, prov?, off }`; `f`: `high`, `low`, `range` (ticks), `mid` ((high + low) ÷ 2), `extUp` (high + multiple × range), `extDown` (low − multiple × range); the extensions rounded to the tick as the chart draws them (nearest, an exact half away from the IB).
- **At bar *k*:** the window is the Initial Balance study's for the bar's last moment (end − 1 µs; [STUDIES](STUDIES.md#initial-balance)); prices are the recorded prints with time in [window start, min(window end, bar end)), or history bars wholly inside the window. **Confirmed** once the bar's end is at or after the window end and the run's data starts at or before the window start with nothing left out; **developing** (provisional, read only with `prov: true`) while the bar ends inside the window; **incomplete** (data starting late, or a history bar spanning a window edge) → unknown.
- **Alerts:** a pattern rule with an `ib` part, or the chart's *Alert on a study…* on an Initial Balance study (its outputs as above; price conditions such as "close crosses above IB high").
- **Validation** (ES, RTH 08:30 CT, 30 minutes, 5-minute bars): prints 08:31 at 100, 08:40 at 104, 08:55 at 98, 09:05 at 110 (ticks). Bar 08:50–08:55: developing 104 / 100 (unknown without `prov`). Bar 08:55–09:00 and later: high 104, low 98, range 6, mid 101, `extUp` 110, `extDown` 92; with multiple 0.5 and a range of 7 (low 97), `extUp` = 104 + 3.5 → 108.

<a id="r4-study-of-study-alert"></a>
### R4. Study alerts on another chart study (F08.08)

- A study alert's study may take **another study's output as its input series** (the chart's `study:<id>#<output>` input), up to three studies deep: `params.input = { study, p, out, input? }`, evaluated as the Pattern Builder's study of a study (`in`). The outer study must read an input series; units are checked as for rules (a price-only study needs a price input). Each study keeps its own warm-up; the alert fires on completed bars as before.
- **Validation:** closes 10, 12, 14, 18; SMA(2) of SMA(2) of close = unknown, unknown, 12, 14.5; "value crosses above 13" fires on the fourth bar only.

<a id="r5-synthetic-bar-alerts"></a>
### R5. Alerts on Renko, vol and point-and-figure bars; count bars from "+ New alert" (F15.04)

- The desk server builds Renko (`n` ticks), vol bars (`target`, `reversal` ticks) and point-and-figure (`box`, `reversal`; high/low or close method with its base interval) with the chart's rules ([CHART](CHART.md#bars)), tested equal to the chart's builder. A bar is **complete when the next bar has started**; its end is the next bar's start. Rules read the bar's prices as the chart draws them (synthetic brick / box prices) and the trades placed in it (volume, delta, footprint); a brick with no trade (a jump of several bricks) has unknown trade values. Signals at exactly the completing print's time count in the next bar.
- The "+ New alert" dialog takes the bars as the chart writes them (`300s`, `5m`, `500T`, `2000V`, `8R`, `300Δ`, `4Rk`, `10/3VB`, `4x3PF`, `4x3PFc1m`).
- **Validation:** Renko 4 from the first print 100; prints 100, 103, 104, 109, 112 → bricks 100→104 (3 trades), 104→108 (1 trade, high 109), 108→112 (1 trade); three completed bricks, the fourth (empty) forming.

<a id="r6-mbo-by-time"></a>
### R6. MBO availability split by time within a run

- Each heat column records whether the market-by-order book was in use when it was sampled (its MBP range `m`, server residuals). A bar's MBO coverage: **full** when every 2 s column with time in [start, end) carries it (no column inside: the last column before the start, if within 5 s), **none** when none does, **partial** otherwise. Iceberg values (and iceberg-kind / native / unclassified counts) are values only on fully covered bars; elsewhere unknown. A session total is unknown from the first bar of the session that is not fully covered to the session's end.
- This applies to heat columns from the desk engine (v11+, which records the book source on every column: a Run on the desk and server alerts). Without heat columns (or with columns from elsewhere) the market's state when the Run was made decides for the whole run, as before. Whether a bar is covered depends only on columns inside it (no later column changes it).
- **Validation:** 1-minute bars 0, 1, 2; columns every 2 s, carrying `m` from 01:30; an iceberg booked 3 in each bar → `iceberg` unknown, unknown, 3; `icebergCum` unknown in all three.

<a id="r7-forming-count-bar"></a>
### R7. Signal inputs on a forming bar (intrabar alerts)

- The forming bar's end is taken as the evaluation's data time + 1 µs (time bars keep start + period). Signal, MBO, liquidity and option inputs read what was known before it. Everything read on the forming bar is provisional and labelled so (as before).
- **Validation:** a 500T bar forming since 10:00:00, data time 10:00:20, an iceberg at 10:00:05 known at 10:00:06 → iceberg-count 1 in the forming bar (it was unknown before this definition).

<a id="r8-print-fills"></a>
### R8. Backtest fills from recorded trades, delay in seconds, exit on the triggering print (F15.05, E13)

- **Settings** (saved in `rule.costs`, version 1, additive): `fills` `'bars'` (default: the earlier rules, so earlier results stay the same) or `'prints'`; `delaySeconds` 0–3600 (default 0).
- **Prints.** Signal bar *i* ends at *E_i*; the order (limit at the signal close *P*) works from *T0* = max(*E_i* + `delaySeconds`, start of bar *i* + 1 + `delayBars`) on the recorded prints in time order (cancelled prints count for nothing), only in the signal bar's session: long — a print below *P* fills the rest at *P*; a print at *P* fills up to its size under `touch` (queue not modelled, an upper bound), nothing under `through`. The exit is a market order sent when the exit bar *j* completes and filled at the **triggering print**: the first print at or after *E_j* + `delaySeconds`, at its price (slippage against the position as before). Entry fills can happen only before the exit print. If that print is in a later session, the exit is the session's last print. Each fill uses only prints up to its own time.
- **Fallback to bars, labelled per hit** (`basis`): a working bar without recorded prints (history), no frozen tape, or no print after the exit trigger in the run's data (exit `bar close`).
- **Bars with `delaySeconds`:** the order works from the first bar that starts at or after *E_i* + `delaySeconds` (a bar cannot be split; conservative).
- MFE / MAE (prints): over the prints after the last entry fill up to the exit print.
- **Validation** (the [BACKTEST](BACKTEST.md) example tape: prints at +1 s, +2 s … in each minute): quantity 5, touch, slippage 1, fee 2.00, `prints`: fills 1 at 02:02, 1 at 02:04 (the cancelled 5 skipped), 3 at 03:01 → filled 5 at 100; exit at the first print at or after 04:00 = 105 at 04:01 → entry 101, exit 104, gross 3 ticks, value 3 × 12.50 × 5 − 20 = 167.50 USD, net 2.68 ticks per unit (bars: 105.00 USD). `through`: 5 at 03:02 (the print at 99). `delaySeconds` 2: no print at or after 04:02 → exit at bar close (104 − 1), labelled.

<a id="r9-csv-import"></a>
### R9. Hits CSV importable into the journal (F16.04)

- The Pattern Builder's **Export hits (CSV)** appends, on every row, `format` (`tradedesk.backtest-result/1`), `symbol`, `market`, `bars`, `rule_name`, `rule_id`, `rule_revision`, `direction`, `exit_after_bars`, `tick_size`, `point_value`, `currency`, `costed_quantity` (and `hypothetical`, when the costed columns are absent); the first columns are unchanged. The journal reads the CSV by column name into the same hypothetical book as the JSON report (one trade per row; the costed part when the costed columns are present). A CSV without these columns (exported before) is refused with the reason ("export again, or import the JSON").
- **Validation:** a run with two hits exported as JSON and as CSV imports as two books with equal trades, symbol, rule and currency (the CSV has no flags or coverage).
<a id="residuals-chart2"></a>
## Chart residuals 2 — TradeDesk definitions (October 22, 2026, `feat/residuals-chart2`)

Written by Claude under Kevin's October 21 delegation; TradeDesk's own, no vendor equivalence claimed; Kevin may change them. Each has its validation example (tests: `tests/desk-residuals-chart2.test.mjs`).

<a id="merger"></a>
### F18.04 — Merger treatment (with symbol changes)
- **Entry.** Corporate-actions table row `{ type: 'merger', oldSymbol, newSymbol, exDate, ratio, cash }`: each old share became `ratio` new shares plus `cash` per old share (cash ≥ 0, default 0). Symbol changes (`type: 'symbol'`) as before.
- **Chart history.** A stock chart joins the histories of the symbols that became it, newest link first, up to 5 links: the chart symbol's own rows from the newest join's date, each older symbol's rows from the next older join's date to the day before its change. Only joins effective on or before the data clock's trade date apply (replay: no future data). A symbol change joins rows as they are (same company). A merger joins the old symbol's rows **only when the new symbol has no rows before the merger date** (a new company formed by it): prices become new-share equivalents (price − cash) ÷ ratio, volume × ratio (also VWAP and per-price rows), cumulative over older mergers; a merger into an acquirer with its own earlier history is not joined (stated) — the acquirer's history stands. Splits / dividends entered under an older symbol apply to its rows. Originals are never rewritten (display copy).
- **Validation.** OLDCO → XYZ on 2026-03-02 (symbol change), XYZ → NEWCO on 2026-06-10 (merger, ratio 0.5, cash 10): OLDCO 02-27 close 40 → 60, XYZ 03-02 close 45 (volume 2,000) → 70 (1,000), XYZ 06-09 close 50 (1,000) → 80 (500), NEWCO 06-10 81 as is; at a clock of 06-09 nothing is joined; NEWCO with a 06-08 row of its own: not joined.

<a id="floating-profile"></a>
### F09.04 — Floating profile
- A volume profile in a box that floats over the price plot (chart study *Floating profile*): its rows are at their prices on the chart's price axis; its left edge and width are shares of the plot width, independent of the bars; it is moved by dragging its title strip (saved with the chart). Scope: the visible bars (whole bars, follows the view), the newest session, the last N sessions combined, or typed ranges combined — the session-profile layouts' calculation (one profile definition). Shown as volume, bid, ask, bid/ask or delta.
- **Validation.** Visible bars 100 ×3, 101 ×2, 102 ×7 (bar 0) and 104 ×10 (bar 1): POC 104, VA 102–104, box at 0.5 × the plot width; dragging the strip 90 px moves its left edge to 0.5 + 90 ÷ width.

<a id="developing-composite"></a>
### F09.04 / F09.05 — Developing levels on composites and typed ranges
- At bar i of a profile made of several reset segments (a composite of sessions, combined dates, a typed range, the union of combined ranges): POC / VAH / VAL of every trade of its member segments up to the end of bar i — earlier member sessions whole, the current one so far, split by trade time at boundaries and range edges exactly as the profile is; a bar crossing an edge without trade times adds nothing (as in the profile). At the profile's last bar the values equal the profile's.
- **Validation.** Composite of 10-06 (100 ×5, 101 ×2) and 10-07 (101 ×4, 102 ×10), 1-minute bars: developing POC 100, 100, 101, 102; VAL 100 throughout; VAH 100, 100, 101, 102. Range [09:00:30, 09:02) with 100 ×4 at 09:00:10 (outside), 101 ×3 at 09:00:40, 102 ×5 at 09:01:10: POC 101 then 102, VA 101–101 then 101–102.

<a id="tpo-composite-naked"></a>
### F09.05 — Naked levels of TPO composites
- When the TPO column shows one profile combined from several windows (composite, chosen dates combined, a custom range over several windows) and that profile is complete (its newest window has ended), its TPO POC — and, with naked VA on, its TPO VAH / VAL — stays naked until the first trade at the price at or after the composite's end (the naked TPO POCs' touch rule). A composite holding the developing window has none (stated). Labelled "composite ‹first date›–‹last date›".
- **Validation.** The desk-tpo-step2 naked fixture, 10-06 + 10-07 combined: POC 100 (3 TPOs), end 10-07 22:00 UTC, traded again by the 10-08 13:00 print; the last 3 sessions as a composite (holding the developing 10-08 window): none, stated.

<a id="ib-references"></a>
### F09.06 — Other IB extension references
- Extensions of m × the IB range R measured from: the IB edges (built: IBH + m·R, IBL − m·R; default), the IB midpoint (MID ± m·R), the opposite edge (IBL + m·R above, IBH − m·R below) or the window's open (OPEN ± m·R; the first bar trading in the window). Same exact hundredths arithmetic and rounding (half away from the IB), same status (developing / completed / incomplete). An unknown open: no extensions, stated.
- **Validation.** IB 100–110: MID ±0.25× → 107.5 → 108 / 102.5 → 102; opposite 2× → 120 / 90 (1× = the edges); open 103 ±1× → 113 / 93.

<a id="size-filter-studies"></a>
### F09.02 — The size filter on other studies
- The visible-range profile and the floating profile (visible scope) may use the footprint's size filter (chart → Footprint → size filter: minimum print or aggressive-order size): each bar contributes its filtered footprint cells (the footprint's one rule), POC / VA from those rows; a bar without trade sizes (history) cannot be filtered and is left out, counted — never shown unfiltered. The shown and total contracts are stated.
- **Validation.** Four 1-lot prints at 100 and a 3-lot at 101 (bar 0), a 2-lot at 102 (bar 1); filter ≥ 3 prints: POC 101, 3 of 9 contracts; off: POC 100; a 50-lot history bar is left out and counted.

<a id="silent-tape-halt"></a>
### F06.06 — Halt inferred from a silent tape
- While the exchange calendar (with the exchange's own mode) says the market is open, no print for at least 30 s of data-clock time on an instrument that normally trades — the median gap between its last 200 prints inside the trailing 30 minutes (cancelled prints left out; at least 20 gaps) is at most 3 s — reads "no prints for N s while open (usually every g s) — possibly halted (inferred from a silent tape; not the exchange's state)" on the newest bar. It ends with the next print. It is an inference, never the exchange's state, and never changes bars or studies.
- **Validation.** Prints every 0.2 s up to 10:00:00: at 10:00:31 "no prints for 31 s"; at 10:00:29 nothing; closed: nothing; prints 5 s apart: nothing.

<a id="orp-early-close"></a>
### E11 — Opening Range Projections and early-close sessions
- A session whose regular hours are shorter than the longest seen (the exchange calendar's early close clips the RTH window) is an early-close session. Default: left out of the calibration (its extensions are not comparable), counted in the status; setting *earlyClose* "include" keeps it. On an early-close day the levels end at its close.
- **Validation.** Normal 11-24 (up 0.5 R) and 11-25 (1.0 R), early-close 11-27 (1.5 R); today's OR 200–210: skip → median 0.75 R → 218 (two sessions, one early close counted); include → 1.0 R → 220.

<a id="c7-bar-studies"></a>
### C7 for bar studies, and Deep Delta as the divergence indicator
- **Recording gap for bar studies.** The market's 2 s heat columns more than 5 s apart ("no samples") inside one trading session; the bar after (or holding) the gap is flagged. TD Effort's window, FVG's three bars, the Gap Detector's bar pair, Shift Candle's run and a Divergence swing pair are not computed across a flagged bar (they restart after it). Rules / offline (no heat columns): no gap known (unchanged).
- **Deep Delta divergence.** Indicator option "Deep Delta": the session-cumulative delta of prints of at least ddMin contracts (default 20; core/deepdelta.mjs, one size range); null from a bar without trade sizes or sides to the session's end. Validation: buy 25 / sell 3 then sell 30 / buy 5 → +25, −5.
- **Validation (gap).** Columns missing 09:01:30–09:02:00 (30 s): bar 09:02 flagged; a 4 s hole is not a gap; the FVG over bars 09:00–09:02 is not formed.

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
- **Validation.** S1 bars (o12 h20 l10 c15), (o15 h25 l14 c22); S2 bars (o21 h24 l18 c22), (o23 h30 l23 c29), (o28 h28 l26 c27). On S2: PDH 25, PDL 10, PDC 22, open 21; current high 24, 30, 30, low 18. Until touched: PDH 25 on S2 bars 0 and 1 (bar 1, 23–30, touches it), null on bar 2; PDL 10 stays. Overnight (CME, RTH 08:30 CT): a 17:00 CT bar h30 l20, then an 08:30 CT bar h35 l25 → ONH 30, ONL 20 on both.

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

<a id="residuals-final"></a>
## Final residuals (October 22, `feat/residuals-final`)

TradeDesk's own definitions (Claude, delegated October 21) for the decisions the earlier rules left open. Each has a validation example the tests use. None changes the replay engine (`REPLAY_ENGINE_VERSION` stays 12).

<a id="history-partly-held"></a>
### H1. A partly-held history group that cannot be made up exactly (LIVE_PROTOCOL back-fill merge)

- **Rule (kept: the desk's).** For one (source time, price, aggressor side) group that the tape holds partly: history rows equal to an unmatched tape print are dropped first (for each held print in tape order, the first remaining row of its size). If the remaining rows add up exactly to the missing quantity (history quantity − held quantity) they are inserted. Otherwise the group is counted **ambiguous** and the first subset of the remaining rows found by the bounded search (≤ 64 rows, missing ≤ 200,000; ascending partial sums, rows in history order) whose sizes add up exactly to the missing quantity is inserted; when no subset does, nothing is inserted.
- **Why this rule and not "insert nothing".** Both keep every row a real history row (nothing invented or split) and both count the doubt. The subset rule keeps the tape's quantity at that time and price equal to the provider's history — a volume figure that is known — instead of leaving a known shortfall; only *which* rows carry it is a choice, and that is what `historyAmbiguous` discloses. It is also what the desk has done since engine v6 (live and replay alike, `planHistory` and `planHistorySteps`), so recorded results, keyframes and checkpoints stay valid: the documentation and the acceptance reader change, the engine does not.
- **Validation.** History rows at one (t, price, buy): 5, 3, 2, 4 (14); the tape holds one print of 6. Missing 14 − 6 = 8; no row equals 6, so nothing is dropped; the rows sum 14 ≠ 8 → ambiguous; the first subset making 8 is {5, 3} → rows 5 and 3 inserted (the group then holds 6 + 8 = 14), ambiguous 1. Rows 7, 7 against a held 5: missing 9, no subset makes 9 → nothing inserted, ambiguous 1.

<a id="option-past-days"></a>
### H2. Option lower panes over earlier days (F14.07, E32, E33)

- **Rule.** A chart's option panes read the gamma result's own series for the data clock's New York day (live: the in-memory series; a replay: the series built from captures at or before the replay clock) and, for the bars of earlier New York days it shows, the server's `gex-series` reply for [the chart's first bar, the end of the previous New York day] (at most the 3 days the server serves; earlier days stay empty). The earlier rows come before the current series' first row; every row at or after the data clock is dropped (no future data). Each New York day starts with a null increment (the server starts every day fresh), so no volume is carried across days. The live near-ATM Call/Put Volume subset is a different population and is never joined to chain samples. No capture → the pane says so (series exist only from when TradeDesk captured chains).
- **Validation.** Clock 2026-10-14 10:00 New York, chart from 2026-10-13 09:30: the request covers 2026-10-13 09:30 to 2026-10-13 23:59:59.999 New York. Earlier rows at 13th 10:00 and 13th 15:00 and current rows at 14th 09:31 and 14th 09:45 give four rows in time order; a current row at 14th 10:05 (after the clock) is dropped. A chart starting on the clock's day asks for nothing.

<a id="replay-option-alerts"></a>
### H3. Server option alerts on replays (F15.04, 7b option inputs)

- **Rule.** A study or pattern alert with an option input is accepted on a replay market (it still fires only while the replay plays, never for a seek or step). It reads the series built from the replay day's captures at or before the replay clock — the gamma result's when a chart watches it, else one the gamma service loads for the alert engine — and every row after the market's replay clock is dropped again in the alert engine. Until a series is there the input is unavailable (reason stated once in the desk log) and the rule cannot fire on it. The bar mapping is the 7b one: a sample belongs to the bar whose [start, end) holds it.
- **Validation.** Replay clock 15:01:40; samples at 15:00:30 (summary 0.2) and 15:01:30 (−0.6) and, already loaded for a later clock, 15:02:30 (−0.9): the engine sees the first two only; "Option Summary below −0.1" fires when the 15:01 bar completes, not on the 15:02:30 sample.

<a id="chart-session-key"></a>
### H4. The chart's session group (F18.01)

- **Rule.** The chart's session lines, resets (VWAP, CVD, profiles), trade dates, day / week / month bars, bar countdowns, IB and TPO windows use the instrument's session key — the exchange plus the root for a product in a session group (CBOT grains; YM / MYM on CME equity hours) — as the hub's markets and the browser store already do (`sessionKey` in `src/core/session.mjs`). Other instruments: the bare exchange, unchanged.
- **Validation.** ZCZ6, a bar at 18:30 CT on Monday belongs to Monday's trade date (grains open 19:00); ESZ6 at 18:30 CT belongs to Tuesday's (CME 17:00). YM's session start is the CME equity open (17:00 CT).

<a id="chart-auction-prints"></a>
### H5. Auction prints in the chart's footprint and profiles, and in the own flow studies (F18.02)

- **Rule.** TradeDesk's auction-print rule (SESSIONS: no aggressor side, within 1 s after an auction the exchange calendar schedules) decides which prints are auction prints; no feed marks them. *Include* (default) leaves every result as before. *Exclude* (chart setting) takes them out of each bar's footprint rows (no-side column), the bar's volume and trade count for the footprint, the profile columns (session, visible, delta), the visible / floating / session-layout volume profiles and their trade-time edges and size filter; candles are unchanged. In TD Pace & Pressure, Volume/Delta Sprint and Speed of Tape (bar and instant) the `auctions` setting *exclude* treats them as cancelled prints (they count for nothing). Without an exchange calendar none is identified (stated in the study status).
- **Validation.** ESZ6, the one-minute bar at the 17:00 CT session open (the Globex opening auction the calendar schedules): prints 17:00:00.200 side none 40 at 5000, 17:00:00.500 buy 3 at 5000, 17:00:01.400 side none 2 at 5000.25. The first print is an auction print, the third is not (≥ 1 s after the auction). Exclude: row 5000 [sell 0, buy 3, none 0], row 5000.25 [0, 0, 2], volume 5, trades 2; include: row 5000 [0, 3, 40], volume 45, trades 3.

<a id="overlay-symbol"></a>
### H6. Overlay Symbol (register row Overlay Chart/Symbol, F17.05)

- **Rule.** A second instrument drawn on a chart. Its value at a bar is its last traded price (cancelled prints skipped) before the next bar's start — the newest bar's at or before the data clock; before its first print a bar is empty. The anchor is the first loaded bar where both instruments have a price (its time is shown). % change, indexed = 100 and mapped by ratio put it on the chart's price scale by factor = chart close at the anchor ÷ overlay price at the anchor (on a price scale the three coincide; the readout gives each mode's numbers: % change of both, indexes of both, mapped price). Mapped by FX multiplies by a user-stated rate (currencies, source and as-of required; refused when the currencies do not need it). Own price scale draws it on its own visible high / low with its own labels (no comparability). A replay chart overlays only a market of the same replay (the same clock); the overlay instrument must differ from the chart's.
- **Validation.** Chart closes 5000, 5010, 5020; overlay last prices 20000, 20100, 19900. Anchor bar 0: factor 0.25; drawn 5000, 5025, 4975; % change overlay +0.50 % / −0.50 %, chart +0.20 % / +0.40 %; indexed 100.5 / 99.5. Own scale: low 19900, high 20100. FX EUR→USD 1.1 (source "ECB", as of 2026-10-21) on an EUR overlay of a USD chart: 20000 → 22000.

<a id="deepdelta-order-forms"></a>
### H7. Deep Delta "Order" unit in the chart and DOM forms (F08.05, E01)

- **Rule.** The chart study and the DOM strip offer Order beside the execution units; it is the existing calculation (`deepDelta(…, { input: 'order' })`, resting liquidity added − pulled per bar from the hub's per-order MBO feed). Without the feed the pane / strip shows the reason; bars outside the feed's coverage are unknown. Each calculation renews the feed request (a store drops a feed nobody asked for in 2 minutes) and a new feed message redraws the chart (throttled like the book studies). Pattern Builder still refuses Order (its rule format is another lane).
- **Validation.** As DEFINITIONS F08.05: a bid of 7 added and 3 of it pulled inside a bar, an ask of 5 added → (7 − 3) − 5 = −1.

<a id="rules-inputs-final"></a>
## Rule inputs, alert inputs and adapter sources (October 23, `feat/rules-inputs-final`)

TradeDesk's own definitions (Claude, delegated October 21; Kevin may change them) for plan build batch 1 (F15.03 / E12, F08.08, Dynamic POC, F17.04). Each has the validation example its tests use. None changes the replay engine (`REPLAY_ENGINE_VERSION` unchanged) or an own-study calculation (`OWN_STUDIES_VERSION` unchanged).

<a id="rule-order-unit"></a>
### B1. Deep Delta "Order" unit in Pattern Builder rules and alerts (F15.03, E12)

- **Rule.** A rule's Deep Delta part takes `input: 'order'`: the chart's Order calculation (resting liquidity added − pulled per bar from the hub's per-order MBO feed, fills excluded; size ranges / bands as on the chart; DEFINITIONS H7, F08.05), with one difference that rules need: each bar's interval ends at the rule's bar end (time bars start + period, count bars the next bar's start) — never "so far" — so order rows after a completed bar's end never count in it. A bar not wholly inside the feed's coverage (before the feed started, or rows not yet final through its end) is unknown (null). Without the feed the part is unknown with the reason ("needs the hub's per-order MBO feed").
- **Where the feed comes from.** Pattern Builder runs: the linked market's feed (asked for when the rule is run; a frozen copy of its rows is taken with the run). Server alerts: the alert engine asks the hub for the market's feed itself (a server-side subscriber, kept while an enabled alert reads it and released 2 minutes after the last use) and judges a bar only once the feed's rows are final through the bar's end (≤ 1 s after the bar closes, the feed's reconcile window), so the value an alert fires on is the value a later run shows. Coverage starts when the feed starts: bars before it are unknown, so an alert armed mid-bar first judges the next full bar.
- **Validation.** One-minute bars 10:00, 10:01 complete, 10:02 forming. Rows: 10:00:10 bid add 7; 10:00:40 the same bid −3 pulled; 10:00:50 ask add 5; 10:01:20 bid add 4; 10:02:05 bid add 9. Rule values: 10:00 → (7 − 3) − 5 = −1; 10:01 → +4 (the 10:02:05 row belongs to the forming bar, not to 10:01). Size ranges filter by the order's size (an add by the quantity added, a pull by the order's size before the decrease): range [5, no max) holds all three 10:00 rows (orders of 7, 7 and 5) → −1, and nothing at 10:01 → 0; range [1, 5) → 10:00 0, 10:01 +4.

<a id="rule-register-runtime"></a>
### B2. Register studies and runtime study modules as rule inputs (F15.03, E12)

- **Rule.** Every register study (`registerstudies.mjs`, chart types `lib:td*`) and every study registered by an installed study module (`rt.<tool>.<id>`) is a rule study part, computed by the same `computeStudy` as the chart on the rule's completed bars (settings checked by the same rules, text settings included). Units are each study's declared units. A register study reading footprint rows gives unknown where a bar has none (its own rule). A runtime module that is not installed (or was removed) is an unknown study: a saved rule naming it is invalid until the module is installed again (the saved rule is kept). A module compute that fails (over budget, wrong shape) makes that part unknown for the run with the module's reason; it never stops the rule's other parts.
- **Server.** The hub loads the same trusted study modules from `runtime/tools` (catalog, kind `study`, trusted only — untrusted modules are never run in the hub), re-reading on a catalog change, so server alerts and saved rules see the same module studies as the chart.
- **Validation.** Bars with highs 14, 13, 17 and lows 9, 11, 11 (ticks); module "bands" study `range` (high − low): rule "range > 4" is true, false, true. Register `tddeltapct` (Delta % of volume): a bar with buy 30, sell 10, volume 40 → 50 %; "pct ≥ 25" true.

<a id="alert-mbo-register"></a>
### B3. Study alerts on register studies, module studies and studies of an MBO-derived input (F08.08)

- **Rule.** The chart's "Alert on this study" accepts a register study, a module study and a library study whose input is an MBO-derived series (`mbo:<output>[:<kind>]`, F08.02). The alert evaluates the same rule part on the server's bars: the MBO-derived input is the Pattern Builder MBO part (`{k: 'mbo', f, p}`) — signals booked per bar as known at the bar's end; iceberg parts need the market's MBO book (refused with that reason when the market has none). The server alert form is `input: { mbo: { f, p } }`, also allowed as the innermost input of a study of a study (≤ 3 deep).
- **Validation.** SMA 2 of "MBO-derived: stop-run contracts" with bars booking 0, 10, 20 → SMA null, 5, 15; "value crosses above 10" fires on the third bar.

<a id="rule-dpoc"></a>
### B4. Dynamic POC as a rule and alert output (register row Dynamic POC)

- **Rule.** Rule study `dpoc` (outputs `poc`, `vah`, `val`; setting `va` 50–95 %, default 70): the chart study's calculation — the profile-levels contributions (a bar wholly inside one session gives its footprint; a tape-built bar crossing a session edge is split trade by trade; a history bar crossing one is left out) and `finishProfile` (ties → lower price; value area grown two prices at a time) — developing through each bar. The session is the rule's trading session (the exchange calendar's session start); a chart with the RTH split or a custom reset window resets differently, so its alert dialog refuses "Alert on Dynamic POC" there with that reason (ETH charts are accepted). Levels in ticks (price unit).
- **Validation.** One-minute bars, session from 17:00 CT: 17:10 100×5, 17:20 101×2, 17:30 100×3, 18:00 102×10 → developing POC 100, 100, 100, 102 (at 18:00: 102 has 10 against 100's 8); VAH/VAL at 18:00 with 70 %: 102 / 100 (total 20, 14 needed: 102 (10) then the pair below 101+100 (10) → 20).

<a id="adapter-sources"></a>
### B5. Registered adapter sources in alerts, journal analysis records and replays (F17.04)

- **Rule.** A market id `<source>|EX:SYM` is accepted by alerts, journal analysis records and saved replays when `<source>` is a built-in source (rithmic, sim, schwab), a replay group (alerts and analysis only) or an adapter source registered on this desk (`AdapterRegistry`). Saved entries naming a source that is not registered now are kept unchanged (an alert stays saved and simply has no market; a saved replay stays in the list and Reopen says the source is not registered); they are never deleted or reported as a damaged file. The replay panel offers recordings of every source the recording catalog holds (adapter sources by their label). The journal never treats a source whose `realtime` capability is `synthetic` as a real price path (as for the simulator).
- **Validation.** Desk with adapter `xconst`: an alert on `xconst|XTST:WIDGET` is saved; `nosuch|XTST:WIDGET` is refused ("not a registered source"); a saved-replay file holding an `xconst` entry parses, and on a desk without `xconst` the entry is listed and its Reopen is refused with "source xconst is not registered on this desk".

<a id="chart-studies-final"></a>
## Chart studies final (October 23, `feat/chart-studies-final`)

TradeDesk's own definitions (Claude, delegated by Kevin on October 21; Kevin may change any of them). Own-study calculations changed: `OWN_STUDIES_VERSION` 3. None changes the replay engine (`REPLAY_ENGINE_VERSION` unchanged).

<a id="c7-final"></a>
### F1. C7 recording gaps in Auction Gap Tracker, Confluence Identifier and Volume Swing (F08.09)

- **Gap.** As [C7 for bar studies](#c7-bar-studies): a bar following (or holding) a hole of > 5 s in the market's 2 s heat columns inside one trading session is flagged; without heat columns (rules, offline) no gap is known and the studies compute as before.
- **Auction Gap Tracker.** A session whose open bar is flagged has no known open: its gap is not tracked (gap null). A flagged bar while a tracked gap is still unfilled ends the tracking: fill % and filled are unknown (null) from that bar to the session's end, the zone ends there labelled "recording gap: fill unknown", and the session is left out of the past-fill statistics (neither filled nor unfilled). A fill found before the gap stays (confirmed).
- **Confluence Identifier.** From a flagged bar to the session's end the session's developing sources (VWAP, developing POC) are left out; an initial balance not yet final at the gap (or whose window holds it) is left out; earlier naked POCs are dropped (whether the gap traded them is unknown). When that session becomes the previous one, its high, low and profile levels (POC, VAH, VAL) are left out; its close stays.
- **Volume Swing.** A leg holding a flagged bar (its first bar included: the gap then lies between the swing bar and it) has unknown volume, delta and volume per tick; its duration and travel stay; label "recording gap: V and Δ unknown". The swings themselves are unchanged (prices of observed bars).
- **Validation.** Auction Gap: previous close 4500.00, open 4510.00, low 4504.00 → 60 %; the next bar is flagged; a later low 4499.75 → fill % and filled null, label "gap +40t · recording gap: fill unknown", not counted in the next session's statistics; an open bar that is flagged → no gap. Confluence (tick 0.25, sources: previous session and gamma): call wall 5011.75, previous POC 5012.25, previous high 5012.75 → cluster score 3 at 5012.25; the previous session flagged → previous POC and high left out → no confluence. VWAP: a session with a flagged bar has no VWAP source from that bar on. Volume Swing: leg volume 800 over 7 ticks → 800, 114.29 per tick; a flagged bar inside the leg → volume, delta and per tick null, travel 7.

<a id="volume-study"></a>
### F2. Volume — chart pane and DOM column (register Volume, flow and DOM catalog rows)

- **Value.** Per chart bar V = the size of every counted print in it (cancelled prints left out; no-side prints included; auction prints left out when the chart excludes them, [H5](#chart-auction-prints)). Units: the instrument's (contracts for futures, shares for stocks), shown in the desk's volume format. Parts: buy (buyer-aggressor), sell (seller-aggressor), no side = V − buy − sell. A history bar without sides: sides unknown (drawn as no side, "sides unknown").
- **Settings (chart pane).** *Colour*: `delta` (default; whole bar by the sign of buy − sell, neutral when sides are unknown), `side` (stacked buy / sell / no side), `direction` (close ≥ open), `plain`. *No-side volume*: `include` (default) or `exclude` (V = buy + sell; a bar with unknown sides → null, not drawn). *Average*: simple average of the last N values (0 = off, default; 1–500), null while any of the N is null or fewer than N exist.
- **Settings (DOM VP column).** The same per price: value = session volume at the price (sell + buy + no side; `exclude` → sell + buy). *Colour*: `plain` (default) or `side` (bar split sell / buy / no side). *Units*: `contracts` (default) or `percent` (value ÷ the sum of the values of every price with the same rule × 100, one decimal).
- **Validation.** Bar buy 120, sell 60, no side 20 → V 200, parts 120 / 60 / 20, colour up (delta +60); exclude → 180. History bar volume 50, no sides → include 50 "sides unknown", exclude null. Average N 2 over 200, 100, 300 → null, 150, 200. DOM row sell 30, buy 50, no side 20; session total 400 with 40 no side → 100 (25.0 %); exclude → 80 (80 ÷ 360 = 22.2 %).

<a id="overlay-history"></a>
### F3. Overlay Symbol over earlier history bars (adds to [H6](#overlay-symbol))

- **Rule.** The overlay instrument's history bars of the chart's window — the same request the chart makes for itself (its days, its bar size, ending at the overlay's session open) — give it values on chart bars before the overlay's tape. A history bar's close is known at its end (start + bar size); a chart bar's value is the newest close or print known before the next chart bar's start (the newest bar: at or before the data clock). Prints of the tape take over from their time. A chart on "tick data only" asks for no overlay history (tick history, F4, is the chart's own only). The anchor stays the first loaded bar where both have a price.
- **Validation.** Chart 1-minute bars 09:00, 09:01, 09:02 (closes 5000, 5010, 5020; the first two history bars); overlay history minute bars 09:00 close 20000 and 09:01 close 20100; overlay print 09:02:10 at 19900 → values 20000, 20100, 19900, anchor bar 0, drawn 5000, 5025, 4975 (ratio 0.25). Without the history: bars 0 and 1 empty, anchor bar 2.

<a id="tick-history"></a>
### F4. Tick history of earlier sessions (F06.04)

- **Rule.** A chart with history precision "tick data only" may ask for the provider's trade history of N earlier trading sessions (setting 0–5, default 0 = none) through the bridge's `replayTrades` (`trades` with a start and an end), one request per session, newest earlier session first. Windows: session k ends where session k − 1 starts (the market's session start for k = 1) and starts at the session start containing the instant before its end (the session table, so weekends and holidays are skipped). **Limit:** at most 5 sessions and 1,000,000 prints in all; a session that would pass the print limit is left out whole, with every older one ("limit reached"); each request times out after 300 s.
- **Prints.** History trade lines (`T`, cb `H`) of that request with source time inside its window; condition trades (`TC`) are left out and counted; prints sorted by source time (stable). Sides as the provider reports them (unknown stays unknown). They are not merged into the market's tape and not recorded; a replay chart does not offer them (a replay's earlier sessions are other recordings).
- **Chart.** The bars are built from them with the chart's own bar builder, before the session's bars, marked "tick history" in the readout (tick precision: footprint rows and sides as for the session tape). A session not received (refused, timeout, limit) stays absent, its reason in the chart's history notes. How far back the provider serves trades is a live check (F06.04 desk step).
- **Validation.** Market session start 2026-10-21 17:00 CT, N 2 → windows [10-20 17:00, 10-21 17:00) and [10-19 17:00, 10-20 17:00) CT, requested newest first. Rows at 10-20 16:59:59 (outside the first window) dropped; a `TC` row counted, not kept; side `''` → no side. Limit 5 prints with sessions of 3 and 4 prints → the newest (3) kept, the older left out ("limit reached").

<a id="auction-vwap-dom"></a>
### F5. Auction prints in the built-in VWAP and the DOM columns (F18.02; adds to [H5](#chart-auction-prints))

- **Rule.** The chart's auction setting *Exclude* also leaves auction prints out of the built-in Session VWAP and of every VWAP study (session, week, month, anchored, rolling): each such print is taken back out of its bar's sums (the VWAP's skip rows). The DOM has its own setting (Settings → catalog → Auction prints): *Exclude* reads an auction-masked tape (auction prints counted as cancelled) in Sold, Bought, No side, Last, VP, Δ, the user profiles, Big Trades, POC Dynamic, Session Imbalance, Volume Swing, the Delta Bar / CVD strips and the DOM VWAP. Book columns are unchanged. Without an exchange calendar none is identified (the DOM footer says so).
- **Validation.** H5's prints (17:00:00.200 none 40 at 5000 = auction, 17:00:00.500 buy 3 at 5000, 17:00:01.400 none 2 at 5000.25): VWAP include (40·5000 + 3·5000 + 2·5000.25) ÷ 45 = 5000.0111; exclude (3·5000 + 2·5000.25) ÷ 5 = 5000.10. DOM VP at 5000: include 43, exclude 3; No side at 5000: 40 → 0; kept 5 + excluded 40 = 45 (volume conserved).

<a id="watchlist-confluence"></a>
### F6. Watchlist confluence (Watchlist and confluence)

- **Rule.** Each watchlist row applies the Confluence Identifier's cluster rule (tolerance 4 ticks, ≥ 3 distinct source types; [Confluence Identifier](#confluence-identifier)) to the levels the row knows: prior settlement (or the previous close as the source gives it), session open, session high, session low, session VWAP and — when the desk holds a gamma result for that market — its call wall, put wall and zero-gamma levels. Column *Conf*: the cluster nearest the last price — signed distance in ticks (cluster price − last) and score, e.g. "−10t ×3"; "~" marks a provisional cluster (a member is developing: high, low, VWAP); hover lists the members; "—" when none. Scanner filter metric "Confluence distance (ticks)" = |distance|. The chart study has more sources (previous high / low / POC, IB, opening-range projections); this column is its row-level reduction.
- **Validation.** Tick 0.25: settle 5000.00, open 5000.50, VWAP 5000.75, high 5010.00, low 4990.00, last 5003.00 → cluster {5000.00, 5000.50, 5000.75}, score 3, price 5000.50, distance −10 ticks, provisional. Without VWAP: none. Without VWAP but a call wall at 5001.00: cluster {settle, open, call wall}, price 5000.50, confirmed.

<a id="dom-reference-final"></a>
## DOM and reference rows (October 23, `feat/dom-reference-final`)

TradeDesk's own definitions (Claude, delegated October 21; Kevin may change them). None changes the replay engine (`REPLAY_ENGINE_VERSION` unchanged): the engine's grid and its sampled values (heat column spread `s` in grid units) stay as they are; everything below is computed in the chart, DOM and alert bar builders from them.

<a id="band-tick-bars"></a>
### R1. Band ticks in box sizes, the price axis, the spread pane and the chart's TD Regime (F17.02, F01)

- **Rule.** On a variable-tick instrument (its INC rows give more than one increment; prices are indices of one exact grid, the gcd of the increments) every size given in **ticks** means **band ticks**: the tick of the band the price is in (bands half-open, a boundary price belongs to the band above). Each grid index k has a band-tick ordinal o(k) = signed band ticks from index 0 (`src/core/band-grid.mjs`); the bar rules run unchanged on ordinals and prices stay exact grid indices:
  - *Range bars* N: a bar is full when o(high) − o(low) ≥ N, or when the next trade would take o-span beyond N.
  - *Renko* N: the next brick closes at the price N band ticks above (2N for a reversal) / below the last brick close.
  - *Vol bars* target T, reversal R: target reached when o(high) − o(low) ≥ T; reversal when the trade is ≥ R band ticks back from the newest extreme.
  - *Point-and-figure* box B: box number = ⌊o(price) ÷ B⌋; a column's low / high are the prices of ordinals bottom·B and (top+1)·B − 1.
  - Progress texts (countdowns) use the same prices. The chart, the server alert bars (`synthbars.mjs`, `countbars.mjs`), the backtest and the MBO panel's swing bars use one rule.
  - *Price axis.* Label steps are multiples of the least common multiple of the bands' steps (every label is a tradable price of its band); the crosshair price snaps to the nearest tradable price of its band.
  - *Spread pane.* Per heat column: band ticks from the column's best bid level to bid + s (s = the column's spread in grid units); a column without a bid level, or before the array's first keyframe, is unknown (never filled in). Bar values are the mean of the known columns, as before.
  - *TD Regime (chart, DOM line, server alerts).* The near depth is ±near band ticks of the mid (E20 `nearDepth` with bands), as the book studies already were.
- A fixed-tick instrument has no bands: every ordinal is the index itself and nothing changes.
- **Validation.** Grid 0.05; bands: below 5.00 tick 0.05, from 5.00 tick 0.25. *Renko 4* from 4.90: up brick closes at 5.50 (4.95, 5.00, 5.25, 5.50); a reversal down from 5.50 needs 8 band ticks: 5.25, 5.00, 4.95, 4.90, 4.85, 4.80, 4.75, **4.70**. *Range 4*: trades 4.95, 5.25 (span 2 band ticks, same bar), 5.75 (4.95→5.75 = 1 + 3 = 4: same bar, now full), 5.50 → new bar. *P&F box 2*: 4.90 is box ⌊98 ÷ 2⌋ = 49 (4.90–4.95), 5.25 is ordinal 101 → box 50 (5.00–5.25). *Axis*: grid steps 1 and 5 → label steps are multiples of 5 grid units (0.25). Crosshair at 5.12 → 5.00; at 5.14 → 5.25; at 4.93 → 4.95. *Spread*: bid 4.95, s = 6 grid (ask 5.25) → 2 band ticks; bid 5.00, s = 5 → 1.

<a id="dom-disabled-reasons"></a>
### R2. DOM disabled-feature reasons (F17.03)

- **Rule.** The DOM maps what it shows to the capability matrix's features (`core/capabilities.mjs` FEATURES, the chart's rule): Bid / Ask / #Ord / P/S columns, the Book Speed strip and the TD column → *DOM* (depth); Sold / Bought / No side / Last / VP / Big columns → *Time & sales* (trades); Δ, S.Imb, V.Swing columns, Deep Delta, Delta Bar, CVD strips → *Delta* (trades + side); the Spread strip → *Spread* (quotes); the Sig column → the Iceberg / Sweep / Absorption signals of its kinds (I, W/S, A); the minimum order filter and the Cumulative Iceberg/Stop strip → *Market by order*; the Important Levels column → *Volume profile* (trades). Each feature in use that the market's matrix makes **disabled** is written in the ladder ("Disabled — <the matrix reason>", one line each) and its column headers carry ⊘; **limited** ones are listed in the inspection data only (as the chart). Without a matrix (no market) nothing is shown.
- **Validation.** A Schwab equity (no MBO, no order ids) with the Sig column (kinds ASWI) and a minimum order filter: Iceberg disabled ("Iceberg signal needs market by order and order ids on trades and individual trades. …"), Market by order disabled; Sweep / Absorption follow their rows. A simulator market with the default columns: nothing disabled.

<a id="dom-important-levels"></a>
### R3. DOM Important Levels (inventory row DOM Important Levels)

- **Rule.** A DOM column "Lvls" with the chart study Important Levels (`lib:tdimportant`, DEFINITIONS #important-levels) computed by the same function (`computeStudy`) on the DOM's own one-minute bars from the market's tape, the chart's session rule (trading session of the instrument's session key) and the study's defaults (prior high / low / close, prior POC / VAH / VAL, session open on; current and overnight off; settable in the DOM's catalog: current, overnight, typed levels). The newest bar's value of each enabled output is marked at its price row: PDH, PDL, PDC, pPOC, pVAH, pVAL, OPEN, H, L, ONH, ONL and typed levels (their label or "L"); several at one row are joined. The prior levels need the previous session in the tape: when the tape holds no completed earlier session the footer says "levels: prior session not loaded".
- **Validation.** As #important-levels: S1 bars (o12 h20 l10 c15), (o15 h25 l14 c22); S2 (o21 h24 l18 c22) → rows 25 PDH, 10 PDL, 22 PDC, 21 OPEN; with current on also 24 H and 18 L. Equal to the chart study's last-bar outputs on the same bars.

<a id="calendar-eurex"></a>
### R4. Exchange calendar v3: EUREX group and the unconfirmed times (F18.01)

- **Rule.** Table data only (`data/calendar/exchange-calendar.v1.json` version 3; the session rules are unchanged, so the engine version stays; the table identity in keyframes changes). EUREX gets its own group (Europe/Berlin, continuous trading 01:10–22:00 for FDAX / FDXM / FESX / FGBL / FGBM / FGBS / FGBX from Eurex's *Trading Calendar 2026*); 2026 days without trading in these products: 1 Jan, 3 Apr, 6 Apr, 1 May, 24 Dec, 25 Dec, 31 Dec (verified there); US holidays do not close them. A CME row is marked verified only where a primary CME document states it; holiday halts and early-close times that CME publishes only in its interactive trading-hours table, which TradeDesk could not read, stay **unconfirmed** (labelled on the desk), with the verified settlement times added to their notes. Columbus Day and Veterans Day (rates): normal hours, verified from CME's 2026 settlement notices ("all products will settle at their normal times") and their absence from CME's 2026 Globex holiday list.
- **Validation.** FDAXZ6 on Thursday 2026-12-24: no session (closed); on 2026-12-23 the session ends 22:00 Berlin (21:00 UTC). EU summer time ends Sunday 2026-10-25: the 2026-10-23 session ends 20:00 UTC, the 2026-10-26 session ends 21:00 UTC. FDAX on 2026-11-26 (US Thanksgiving): a normal session.

<a id="platform-final"></a>
## Platform — backup and recovery, recording provenance, expected-move calibration (October 23, 2026, `feat/platform-final`)

Written by Claude under Kevin's October 21 delegation, before the code (plan batch 5). **TradeDesk's own definitions; no vendor method or equivalence is claimed; Kevin may change them.** Version constants: `BACKUP_FORMAT 1` (scripts/desk/backup.mjs), `PROVENANCE_FORMAT 1` (server/desk/provenance.mjs), `EM_CALIBRATION_VERSION 1` (src/core/em-calibration.mjs). Tests: `tests/desk-backup.test.mjs`, `tests/desk-provenance.test.mjs`, `tests/desk-em-calibration.test.mjs`, `tests/desk-browser-state.test.mjs`.

<a id="desk-backup"></a>
### P1. Desk-state backup and restore (row Backup and recovery)

- **What desk state is.** Under the runtime folder: `desk/settings.json`, `desk/workspaces/*.json` (named workspaces), `desk/replays.json` (saved replays), `desk/journal.json`, `desk/journal-imports/**` (imported originals, by SHA-256) and `desk/journal-media/**` (screenshots), `desk/alerts.json` and `desk/alerts-log.ndjson`, `desk/patterns.json` (rules), `desk/browser-state.json` (the browser mirror below: current layout with every chart's drawings, libraries — templates, indicator configurations, drawing styles, presets, shortcuts — themes, preps and reviews, corporate-actions table, replay time zone), `desk/em-calibration.json` (P3 ledger), `desk/provenance/**` (P2 writer logs and manifests), and the tool store: `tools/**`, `tool-store/**`, `tool-backups/**`. **Never included:** credentials and secrets (`desk/bin/**`, `desk/control.token`, anything in Windows Credential Manager), process files (`*.pid`, `supervisor.*`, `shutdown-result.json`), logs and crash reports, caches that are rebuilt (`desk/verified-reads.json`, `desk/replay-checkpoints/**`, `live-store-derived/**`), temporary files (`*.tmp`, `*.part`). **Recordings** (`live-store/**`) and option-chain captures (`options-chains/**`) are included only with `--include-recordings`.
- **Browser mirror.** Desk state the browser keeps (localStorage keys starting `tradedesk.`, except the transient `tradedesk.desk.alertSounded` and `tradedesk.desk.drawingClipboard`) is sent by the main desk window to the hub at most every 30 s when it changed and when the window closes, and kept in `desk/browser-state.json` (`{ version 1, savedAt, keys }`, ≤ 8 MB, replaced atomically). A restored mirror carries `restore: { id }`; the hub announces it to every window; the main window keeps a copy of its own keys on the hub (`desk/browser-state.pre-restore-<id>.json`), replaces its `tradedesk.` keys with the restored ones, marks the id applied and reloads; until a window with that id applied saves, the hub refuses mirror saves from other windows (a stale window cannot overwrite a restore).
- **Backup.** `TradeDesk.cmd backup <folder> [--include-recordings]`. No default folder: Kevin names it, and it must already exist. Each backup is a new subfolder `TradeDesk-backup-<UTC yyyymmdd-hhmmss>` (never an existing one) holding `files/<runtime-relative path>` and `manifest.json` (`{ format 1, createdAt, deskCommit, runtime, includeRecordings, files: [{ path, bytes, sha256, mtimeMs }], totals }`). Each file's SHA-256 is of the bytes copied (a file the desk replaces while it is read is read again, up to 3 times, else reported). Allowed while the desk runs (the desk writes its state files by atomic rename). **Verification (part of every backup):** the backup is restored into a new empty scratch runtime and every restored file's SHA-256 and size must equal the manifest; the result (`verified: n of n`) is written to `verify.json` in the backup and printed; a mismatch fails the backup (exit code 2). `TradeDesk.cmd backup-verify <backup folder>` re-checks the copied files against the manifest at any time.
- **Restore.** `TradeDesk.cmd restore <backup folder> [--exact]`. Refused while the desk runs (stop it first) and refused when the backup does not verify. Before any file is replaced, every desk-state file that exists now (the whole P1 set, not only the ones that differ) is backed up to `runtime/backups/pre-restore-<UTC stamp>/` in the same format and verified; then each backup file is written by temp file and rename; the restored mirror gets its `restore` id. Files present now but not in the backup are kept unless `--exact` (they are in the pre-restore backup either way). After the restore every restored file's SHA-256 must equal the manifest (printed: `restored n of n, hashes equal`). Nothing is ever deleted from the backup folder.
- **Validation.** A runtime holding settings, two workspaces, saved replays, a journal with one import and one screenshot, alerts and their log, rules, a browser mirror with one chart drawing, and one installed tool: backup → verify 13 of 13 (scratch restore, hashes equal); `control.token`, `desk/bin/TradeDesk.CredStore.exe` and `server.log` absent from the manifest; restore into a second runtime holding a different `settings.json` and an extra workspace: pre-restore backup holds both, restored hashes equal the manifest, the extra workspace kept (removed with `--exact`); restore refused while a desk answers its health check.

<a id="recording-provenance"></a>
### P2. Recording provenance manifest and lineage (row Preserved history and provenance)

- **Writer log.** Each time the recorder creates a segment file it appends one line to `desk/provenance/writers/<UTC day>.jsonl`: the file (recording-relative path), source, instrument, hour, part, creation time, the desk run id and pid, the desk's git commit (read from the repository's `.git`, `unknown` when absent) and `RECORDER_FORMAT`. Segments recorded before this log existed have writer `unknown (recorded before the writer log)`.
- **Day manifest.** For one UTC recording day: every segment file of every source and instrument in recorded order — name, hour, part, bytes, modification time, SHA-256 of the file's bytes, records read and first/last receive time (the recording's own hour index, recovery rules included), GAP messages (the data source reported lost data), quiet stretches ≥ 2 min, damaged-segment figures, writer. Per instrument: hours present, hours **missing** between its first and last recorded hour, GAP count, quiet stretches, damaged segments. Day totals and `sources`. `manifestSha256` = SHA-256 of the canonical JSON of the file list (path, bytes, sha256). A day that is still being recorded (the current UTC day) is **provisional**. A file whose size and modification time equal the previous manifest's entry keeps that hash (`hashFrom: previous`; `--rehash` hashes again).
- **Lineage.** Manifests are never overwritten: a build whose `manifestSha256` equals the latest version's only refreshes `checkedAt` in the lineage; otherwise it is written as the next version `desk/provenance/manifests/<day>.v<n>.json` and the lineage (`<day>.lineage.json`) records the version, build time, provisional flag and the change from the previous version: files **added** (a later part, a recording completed), **removed** (retention or by hand; the day folder gone = `day removed`), **changed** (same file, different bytes — for a non-provisional version, or for a segment of a provisional one that is not its instrument's last part, flagged **altered after closure**). The lineage view (desk: Replay panel → Provenance; `TradeDesk.cmd provenance --view`) lists each day's versions and changes and its gaps.
- **Validation.** A day with ES (hours 14, 15 with parts 0 and 1, 17: hour 16 missing) and NQ (hour 14 holding one GAP line): manifest hashes equal independent SHA-256 of the files; ES missing [16]; NQ 1 GAP; a second build unchanged → still v1; a new part added → v2 with `added`; a closed segment's bytes changed → v3 with `changed`, `altered after closure`.

<a id="em-calibration"></a>
### P3. Expected-move calibration from TradeDesk's own chain captures (F14.05 / E26)

- **Input.** Only TradeDesk's own stored chain captures (`options-chains/<capture key>/<New York date>/<ms>.json.gz`, OPTIONS §9); nothing is fetched. The expected move at a capture is the desk's own (OPTIONS §13) on the default selection (nearest 2 expiries, 40 strikes per expiry), anchored at the capture's spot.
- **Daily observation.** For consecutive sessions d1 → d2 (d2 the next stored date and no weekday between them; a pair across a missing weekday or a holiday is skipped): start = the last capture of d1 in [15:45, 16:00] New York, end = the last capture of d2 in [15:45, 16:00]; z = |S_end − S_start| ÷ daily move at start.
- **30-minute observation.** On each date, the windows starting 09:30, 10:00, …, 15:30 New York: start = the first capture in [w, w + 2 min], end = the first capture in [w + 30 min, w + 32 min]; z = |S_end − S_start| ÷ 30-minute move at start.
- An observation whose start capture has no expected move (no expiry with IV beyond the horizon, no spot) is skipped and counted by reason; an unreadable capture is skipped and counted.
- **Report** per capture key and horizon: observations n, sessions, coverage at 1σ (share z ≤ 1) and 2σ (z ≤ 2) beside the normal reference 68.27 % / 95.45 %, each with a Wilson 95 % interval, scale ratio = √(mean z²) (1 = the band's size matched the realised moves; > 1 realised moves were larger), median z. **Sufficiency:** daily ≥ 20 observations; 30-minute ≥ 10 sessions and ≥ 100 windows. Below that the status is **insufficient sessions** (`have n of N`) and no coverage figures are given. A description of past captures — not a probability guarantee.
- **Ledger.** Observations are kept in `desk/em-calibration.json` by id (`key|horizon|start ms`) so that pruning captures (30-day retention) does not shrink the report; a kept observation is not recomputed; a new `EM_CALIBRATION_VERSION` starts a new ledger (the old one is kept as `em-calibration.v<old>.json`).
- **Validation.** Key SPY, IV 0.20 every capture (one expiry 3 days out, ATM strike = spot): close captures 15:59 on Mon 100, Tue 101, Wed 103.5, Thu 103.5 (Fri missing; next Mon 104): daily moves 1.259882, 1.272480, 1.303977; z = 0.793725, 1.964667, 0 → 3 observations (Thu → Mon skipped: a weekday between); coverage would be 2/3 at 1σ and 3/3 at 2σ, scale ratio 1.223372, median 0.793725 — status insufficient sessions (3 of 20). 30-minute: Mon 09:30:30 100 → 10:00:30 100.2: move 0.349428, z = 0.572364.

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

TradeDesk's own pass rules (Claude, delegated October 21; Kevin may change them) for the `run.mjs --suite flow` checks of [ACCEPTANCE](../archive/process-2026-11/ACCEPTANCE.md) where the rules above leave a detail open. The harness re-derives every expected value from the recording (`tests/helpers/independent/flow-expect.mjs`), never from desk code; its examples are `tests/acceptance-flow2.test.mjs`. Times are placement times (the tape's bar coordinate) unless stated.

- **P1 Aggressive orders and Big Trades.** Orders by [R1](#td-order-grouping); the browser keeps aggressor ids only for its newest 50,000 live prints (history rows neither carry nor count), older prints group by source time + side. An order's price is its volume-weighted tick rounded to the nearest tick (halves up). A Big Trades cell is "count · largest": orders of every side, largest = the first order of the largest size. Example: R1's orders A 5 @400 + 3 @401 → 400.375 → 400; C 6 @399 + 2 @398 → 399; minimum 8 → 400: "1 · 8", 399: "1 · 8", the no-side print 9 @398: "1 · 9".
- **P2 Signals column (E17 on the DOM).** A signal is marked when its time (the first print of its flow / order) is in (now − lookback, now]: A at the absorption level, S (stop-run sweep) and W (other sweep) at the sweep's **last** price, I at the iceberg's level; text = the letters in the order A S W I, each followed by its count when > 1 ("A2 W").
- **P3 Strips.** Delta Bar and CVD buckets are multiples of their period (epoch-aligned) from the session start; a bucket ending at or before the start is null. The CVD size band [min, max] is inclusive (0 = no bound) and filters no-side prints (unit print) or no-side groups (unit order) the same way; they count in "(?n)". Book Speed and Spread are judged at the desk's own 250 ms column times with values re-derived from the lines (book updates per column × 4; rebuilt best ask − best bid). The DOM E19 strip books increments from the session start's bucket to the data clock, signals as the hub published them (their size histories).
- **P4 Zig Zag start (Volume Swing, E04).** Before the first swing the highest high and lowest low since the first bar are tracked; once they lie on different bars and are ≥ the reversal apart, the extreme that came first is the first swing (the [percent rule](STUDIES.md)'s "whichever extreme came first", for every mode). The E04 example then also has a swing low at b0 confirmed at b1, ahead of its stated swings (high b1 at b2, low b3 at b4; leg b2–b3 = 800).
- **P5 DOM VWAP periods.** Rolling seconds / minutes: prints with time in (t − W, t], t = the newest print. Rolling orders: the last N runs of consecutive prints with the same placement time and side (as bars count orders); fewer → none. RTH: the segment holding the data clock (ESZ6: before 08:30, 08:30–15:00, after 15:00 CT). Week / month: prints whose trading date (the day after the session's 17:00 CT open) is in the data clock's Monday–Sunday week / calendar month. Envelopes VWAP ± k·σ or VWAP × (1 ± k/100), in ticks; tolerance 1e-6 tick. Coverage notes are reported, not judged (a replay holds only its day).
- **P6 Pixel probes (F12 "look once").** A pixel is *drawn* when its colour differs from both the theme's `chartBg` and `grid` by more than 30 (sum of |ΔR|, |ΔG|, |ΔB|). Heatmap (1 tick per row, size filter 50 hide): probe levels whose displayed size is the same at every 250 ms sample of the last 45 s (so whichever column or bucket covers the pixel shows that size), one side only, ≥ 2 ticks from every print of the last 60 s and ≥ 1 tick from signal marks, below the readout / legend (y ≥ 150 px); at three times in the last 30 s: size ≥ 50 → drawn, 0 < size < 50 → not drawn. Liquidity flow pane: at the bar's x the pane's column holds a pixel within 40 of `candleUp` (net > 0) or `candleDown` (net < 0) drawn at 70 % over `chartBg`, and neither for a gap; inspection data: net = added − removed, removed by executions ≤ removed. Regime strip: its band starts exactly at the plot's bottom edge, every classified minute cell is drawn at its x, its label is in the readout; the spread and book-speed panes each hold a drawn pixel. Pop-outs: each popped-out heatmap's window draws (rendered at its store version), its store is at the target and its newest heat column on the last grid time ≤ the target, with drawn heat pixels.
- **P7 Signal evidence (F13.01, F13.06, E14).** The opened row shows "Model ‹id› v3" with id td-iceberg / td-sweep / td-stop-run / td-absorption (detector rules v3, [HEATMAP](HEATMAP.md#evidence)) and "Known at hh:mm:ss"; iceberg: "order id ‹id› (from the feed)" and, for a native over-fill, "filled ‹fills naming the order as passive› · largest displayed ‹peak in the D lines›"; sweep: "‹levels› levels, ‹prints› prints, ‹size› contracts" (+ the session-extreme lines for a stop run); absorption: "‹size› contracts in ‹prints› prints", "threshold ‹t›", and the invalidation "broken: price later traded through the level" exactly when the re-derived flow was broken.
- **P8 DOM interaction.** Header-edge drag (F11.03): the saved width = round(width before + drag ÷ the panel's width scale) within ±1 px, clamped 24–240; the same width saved and drawn after a reload. Reset while playing (F11.04): the reset time is the data clock at the press — at or after the store's replay position read just before the item is chosen, so prints the ladder already shows never count; the reset profile = volume per price of the prints placed at or after the saved reset time, the session profile = session volume, both at the paused clock.
- **P9 Cumulative line (F13.02).** The MBO panel's text reads "iceberg ±n" (— without MBO) and "stop runs ±n" with the ledger of the signals known by the clock (held at the target with their size histories), after the seek back and back at the target.

<a id="b2-study-acceptance"></a>
## Study inventory acceptance — pass rules (batch B2 `acceptance/studies`, October 23)

**TradeDesk's own pass rules (Claude, October 23, 2026; Kevin may change them).** They decide `node archive/process-2026-11/acceptance-robot/scripts/run.mjs --suite studies` (`archive/process-2026-11/acceptance-robot/scripts/checks/studies.mjs`, matrix rows in [ACCEPTANCE](../archive/process-2026-11/ACCEPTANCE.md#study-inventory)). Expected values come from the recording files and the definitions here and in [STUDIES](STUDIES.md) (`tests/helpers/independent/expect-studies.mjs`), never from desk code.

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
  - *Speed of Tape, aggressive orders*: orders by [R1](#td-order-grouping) — the recorded aggressor order id where the browser keeps it (its newest 50,000 live prints), else the same source time and a known side; an order counts in the bar of its first print. (Corrected October 23: the first reading assumed the recording's tape rows carry no aggressor ids; the desk's Rithmic recording does.)
  - *Book studies (Liquidity Scan, Liquidity Tracker, TD Wall threshold, TD Reload threshold)*: samples at the page's own 250 ms heat columns (the read-only hook's `heatTimes`), each the book rebuilt from the recording after every line received at or before its time (MBP inside its range, MBO totals beyond). C7 restarts: > 5 s between columns, a book image (QI, GAP, an MBO image once the order book was ready), a new session, 5 s without a book update. Tracker: d = depth (±10 ticks of mid) ÷ median depth over [t − 30 min, t), at least 10 minutes after the restart. Wall: max(floor, k × median of the side's best non-empty levels) at the newest whole second up to the newest column before the tape clock. Reload: max(20, 3 × median of the monitored sizes, ±20 ticks of the mid rounded half up, one sample per whole second over (t − 5 min, t]), null for 60 s after a restart.
  - *E04*: the Swing legs layout's hover values at the newest bar are the developing leg's (the bars after the last confirmed Zig Zag swing's bar). *E09*: NQ 40-tick range bars; with fewer than 20 of them before the target, 8-tick range bars as well. TD Effort's average: EMA 20 seeded with the first value, from the 20th bar.
- **P6 Self-test.** `--perturb-studies <ids|all>` (never on the desk) shifts every expected number; each check holding a non-null expected value must then FAIL.

<a id="charts2-acceptance"></a>
## Chart acceptance pass rules (October 23, `acceptance/charts2`)

TradeDesk's own pass rules for the chart checks of `run.mjs --suite charts` that needed one (Claude; Kevin may change any). The expected side is always re-derived from the recording files and these documents (`archive/process-2026-11/acceptance-robot/scripts/lib/expect-charts2.mjs`), never from desk code.

<a id="td-pace-acceptance"></a>
### P1. TD Pace & Pressure events on a replay (F08.06, `STUDY-PACE-EVENTS`)

- **Reading of [F08.06](#td-pace) used.** Evaluated seconds: every whole second *t* from a restart + W up to the data clock (the newest print's time). r(t) = volume with time in (t − W, t] ÷ W. The baseline sample of second *s* is the window volume at *s*; b(t) = the median (mean of the two middle values for an even count) of the samples of the seconds in (t − B, t − W] since the restart, ÷ W, defined once there are at least 10 × 60 of them; I = r ÷ b; P over the same window. Steps 4–6 as written (acceleration: I ≥ 2, r ≥ 1.5 × r(t − W), |P| ≥ 0.3, armed; re-armed after I < 2 for W consecutive evaluated seconds; slowdown: the first second within F with I ≤ 0.75; exhaustion: no print beyond the acceleration window's extreme in direction d by ≥ 1 tick between the two).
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
