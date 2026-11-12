# Options profiles, GEX and as-of history — rules

Written October 21, 2026 for branch `feat/options-step8a` (F14.01, F14.03, F14.13, E21, E22, E27); §11–16 added for `feat/options-step8b` (F14.02/E24, F14.05/E26, F14.07/E32/E33, option presets, Schwab futures options). These are TradeDesk's own conventions; no vendor equivalence is claimed. Code: `src/core/gex.mjs` (calculations, shared by server and panel), `server/desk/gex.mjs` (sources, captures), `server/desk/schwab.mjs` (chain read path), `src/desk/panels/gamma-panel.ts` (panel). Tests: `tests/options-profiles.test.mjs`. Levels for the chart (call resistance, put support, 0-cross, …) keep the TTD-V2 method in [LIVE_PROTOCOL](LIVE_PROTOCOL.md) unchanged.

## 1. Sources and contract identity

| Source | Chain | Gamma | Volume | Multiplier / deliverable |
|---|---|---|---|---|
| `schwab` | TradeDesk's own Schwab chain request (80 strikes, expirations ≤ 45 days), stocks, ETFs and index options | provider gamma; if missing, modelled from the provider IV (§4) | provider `totalVolume` (session to date) | provider `multiplier` (standard 100 shares); deliverable in shares |
| `cme` | Options on the future from the Rithmic feed (needs CME options entitlement; the simulator offline) | Black-76 from quote mid (last/settlement fallback), r = 0 | not tracked (shown as "no volume") | the future's point value; deliverable 1 future |

**Board life (`cme`; November 2, 2026).** A board of options on the future starts when a futures market is watched with mode `cme`, or `auto` while the Schwab chain is unavailable, and from the capture schedule (§9) for a kept board. The hub log names who started it: `[desk] gamma: options on NQZ6 (rithmic) board started for rithmic|CME:NQZ6 — mode auto (automatic: <why Schwab was unavailable>); watched by client #N (connected …)`. It stops — releasing its option quote subscriptions, logged with the reason — when the automatic source returns to Schwab for that market, when the market has no watcher left (unless the schedule keeps it: only when the view's own mode is `cme`, or `auto` on a live Rithmic future with no ETF chain such as CL or GC where the board is the only source, and the board's result was in use — a board `auto` fell back to while Schwab was unavailable is never kept), when it is unwatched and kept and its source disconnects (the keep stays and the schedule starts it again once connected; a watched board keeps computing on its last quotes until the view changes), when the market is removed, and at desk stop. From October 26 to November 2, 2026 an NQ board started during a Schwab outage kept quoting and recording after Schwab came back; the first rule closes that.

Each contract keeps: option symbol, underlying, expiry date, settlement style (P = PM, A = AM), put/call, strike, multiplier, non-standard flag, gamma and where it came from (provider / modelled), IV (decimal), open interest, volume, and the chain's as-of time. Sources stay distinct: the panel names the source, and a Schwab ETF chain projected onto a future says so.

**Futures from ETF chains.** NQ/MNQ use QQQ, ES/MES use SPY (TTD-V2 projection: futures price = ETF strike × futures last / ETF last). Outside regular hours the ratio is the one at the last session close: the future's price in the minute of the ETF's last regular-hours bar, from Schwab's 1-minute history (`server/desk/close-ratio.mjs`), so levels stay on the same futures price overnight and match the Futures watch panel. The live ratio stands in until that history answers; a replay or the simulator never uses it (Kevin, 2026-11-11). Profile values stay in the ETF's units (shares, ETF spot); only the price axis is projected. **What CME futures-options data would add:** options on the future itself (no ratio or basis error), exposures in futures contracts and futures dollars, settlement-based OI per CME contract, and the CME expiry calendar (weeklies, EOM, quarterly). Without the entitlement, the `cme` source reports "no options listed … (or not entitled)" and Schwab ETF/index chains are the supported path.

## 2. As-of time

- `capturedAt` is TradeDesk's receipt time of the chain response (UTC ms). It is the chain's as-of time; Schwab's own quote times are not used for it.
- Open interest is the provider figure; for US listed options it is normally the previous session's OCC figure (effective date = prior trading day), so intraday OI does not move. Volume is the session total up to the as-of time.
- Times are shown in America/New_York with the zone abbreviation (EDT/EST); every date/time rule below is computed with the IANA zone, never with a fixed offset, so DST changes (2026-11-01, 2027-03-14) are exact.

## 3. Expiry handling

- Expiry instant: PM-settled (`P`, default, stocks/ETFs/SPXW/weeklies) = 16:00 New York on the expiry date; AM-settled (`A`, e.g. standard monthly SPX) = 09:30 New York on the expiry date (last trading day is the day before; the contract stops contributing at the open).
- **Expired:** as-of ≥ expiry instant → excluded and counted as `expired`. A same-day PM contract before 16:00 is 0DTE and included.
- **DTE** = New York calendar days from the as-of date to the expiry date (0 = 0DTE). Days window: expiry date ≤ as-of date + 45 days.
- **Time to expiry** for modelled gamma = (expiry instant − as-of) / (365 × 86 400 000 ms) — ACT/365F.

## 4. Inclusion and coverage

- Row must have CALL/PUT, a positive strike and a valid expiry date; otherwise `bad row`.
- **Non-standard** contracts (multiplier ≠ the chain's standard: 100 for Schwab equity/index options, the future's point value for CME; or the provider's `isNonStandard` flag) are excluded and counted — their deliverable is not one standard lot.
- **Open interest / volume:** a non-negative integer, else "missing". Zero OI is kept and contributes 0 (counted as `zero OI`).
- **Gamma:** provider gamma if finite and ≥ 0 (Schwab sends −999/NaN when it has none); else **modelled** with Black–Scholes gamma at r = 0, q = 0 (= Black-76 with F = spot) from the provider IV (Schwab `volatility` ÷ 100, valid when > 0) and §3's time to expiry; else **no gamma** — the contract still counts for OI/volume profiles but not for gamma-weighted ones. Modelled counts are shown. **An impossible provider gamma is modelled too** (`gammaOutliers`; November 3, 2026): above 0.05, at least 5 times the model's, and at least 5 times the other side's at the same strike and expiry; the capture keeps the raw value.
- **Partial chains:** for the selected strikes the panel shows strikes with both call and put, call-only and put-only counts, and marks the selection *partial* when any strike lacks a side or any selected expiry has no rows.

## 5. Selection (F14.01)

- **Source:** automatic, Schwab, or options on this future (existing selector).
- **Expirations:** nearest *N* (default 2, TTD-V2), 0DTE only, all within 45 days, or one listed date. Expired contracts never count.
- **Chain size (the gamma panel's own view, live Schwab chains):** the panel can ask for 80 strikes over 120 or 400 days, or all strikes over 45 days (two requests, calls and puts, since Schwab refuses `$SPX` and `$NDX` as one; if either fails the panel says so and keeps the standard chain). Its 45-day edges then read as the longer days. Everything else in this document uses the standard chain: levels, the chart, alerts, the heatmap, captures and series. A date only a wider chain has reaches the chart as nearest 2. Fetched at most every 5 minutes per symbol and size, not recorded.
- **Strike range** per expiration: nearest *N* strikes to spot (ties → lower strike; default 40, TTD-V2), within ± *p* % of spot, or all fetched strikes.
- The chart's gamma levels and GEX column keep TTD-V2's near2_40 selection; the panel's choices apply to the panel's profiles and activity levels.
- <a id="expiry-reopen"></a>**Chosen expiry kept on reopen (October 22).** The panel saves the chosen Expirations value; a listed date
  (YYYY-MM-DD) is held until the first chain is read and then selected when that chain lists it (within the days-to-expiry
  window). When it does not (expired, or outside the window), the panel says "Saved expiry … is not in this chain …",
  shows the nearest 2 expiries as before, and saves that. The four named choices (nearest 2, excluding 0DTE, 0DTE, all) were
  already kept.

## 6. Profile weights (E21) and splits (F14.03)

Per contract (OI = open interest, V = volume, m = multiplier, u = underlying point value: 1 for stocks/ETFs, the future's point value for CME):

| Weight | Value per contract | Unit |
|---|---|---|
| `oi` | OI | contracts |
| `volume` | V | contracts |
| `gamma_oi` | γ × OI × m / u | underlying units (shares / futures) of delta per 1.00 move |
| `gamma_volume` | γ × V × m / u | same |
| `gex` | signed exposure, §7 | chosen unit |

Activity weights are always ≥ 0: calls on one side, puts on the other; **net** = call − put; **total** = call + put. Splits: **net** (one bar per strike), **call/put** (two sides), **by expiry** (each selected expiry's total per strike, stacked). Everything is labelled "modelled from open interest — not observed positions"; classified (observed) inventory is a licensed-data row and is not claimed.

## 7. GEX conventions (E27)

- Dollar gamma per contract: γ × OI × m × S², S = the chain's **anchor price at the as-of time, the same S for every strike** (never the strike, never a later price).
- **Anchor price (`anchorChain`; Kevin's decision, October 31, 2026, [DECISIONS](../archive/process-2026-11/DECISIONS.md#oct31-weekend-anchor)).** S is the stock price from the same moment as the option quotes. Schwab's chain carries its own underlying price (the latest print, after hours included) and the underlying's last; while the market is open they agree and S is Schwab's underlying price. When the newest contract quote time is more than 15 minutes older than the underlying's quote time and the last is a different positive price, S is the underlying's last (the price the options were quoted against) and the result says so (`spotBasis`, `anchor.switched`; the panel's chain line shows both prices with their times). Applied once, at the chain boundary, everywhere a chain is computed from: the live Schwab fetch, the chart-level analytics and series (live and seeded from captures), the heatmap tiles, the expected-move calibration and the panel; stored captures keep Schwab's own price in `spot` and the store returns them as stored, so a capture sent to the panel still carries both prices; the selection of the nearest strikes follows S too. Sources without a last (cme, schwab-fop) are never switched. The chart's hedging column (`chartHedging`) anchors the same way. The ETF → futures ratio (`GexService.projection`) is not part of the rule: it maps strikes by the live futures / ETF relation (the ETF's streaming last; the chain's `last` only as a fallback when the ETF has no live tick), which is a scaling of strikes, not the price the levels are computed at. October 31 example (SPCX, Saturday): Schwab's underlying price 136.05 set at 18:59 CT, the option quotes to 15:00 CT, last 134.72 → S = 134.72; the walls (strike prices) do not move, zero gamma, the regime value and the expected-move bands do.
- **Units:** `usd_1pct` = × 0.01 — dollars of delta change for a 1 % move (panel default); `usd_1x` = no 0.01 — per 1.00 (100 %) move (TTD-V2 units; the chart's levels and GEX column); `units_1pt` = γ × OI × m / u — shares/futures per 1.00 point. Scaling never changes level choices.
- **Position (sign) models:** `classic` = +calls / −puts, the conventional assumption that dealers are long the calls and short the puts customers trade — a labelling convention, not observed inventory; `gross` = all positive (size of exposure regardless of side). Net per strike = call + put under the chosen model.
- **Cumulative strikes vs spot repricing:** the 0-cross level is where the running sum of net GEX across ascending strikes changes sign, at the fixed as-of S. The spot-repriced zero-gamma level (every contract's gamma re-evaluated at hypothetical prices) is §11; the two differ and are labelled separately.

## 8. Activity levels (E22)

From the selected profile and weight: Call #1–#3 (largest call value), Put #1–#3 (largest put magnitude) and Total #1–#3 (largest call + put magnitude). Zero values never rank. Ties: larger value, then nearer to spot, then lower strike. Levels are projected like the profile and shown with their weight and unit and what the rank counts: "Call OI #1 (call side)", "Put GEX #1 (put side)", "Total GEX #1 (call + put, gross)".

**Labels say the rule (fix/gamma-panel-labels, October 31, 2026).** The TTD-V2 chart levels "Call Concentration #n (net)" / "Put Concentration #n (net)" rank strikes by **net** exposure (calls − puts at the strike), so a strike heavy on both sides (SPCX 145 on October 31: 2,854 calls against 2,692 puts) can be Call GEX #1 (call side alone) and only Concentration #3. The server's chart levels use the default selection (`describeSelection`: "nearest 2 expiries × 40 strikes"), the panel's bottom section the panel's own selection; the zero-gamma label carries the selection it was computed on, so the two values differ by selection, not by rule. The expected-move rows name the formula (spot × ATM IV × √h) and the panel's chain line shows Schwab's underlying price beside the underlying's last and the newest contract quote time when the two prices differ (seen outside regular hours; Schwab does not document which quote each field is, so the panel states what is shown, not a cause).

## 9. As-of history (F14.13)

- Every Schwab chain TradeDesk fetches (at most one request a minute per symbol, failed requests included) is stored as `runtime/options-chains/<SYMBOL>/<New York date>/<capturedAt>.json.gz` (format `v: 1`, packed rows with the fields in §1). Days older than 30 are pruned; nothing else is deleted. Write failures are reported in the result, never silently retried.
- The panel lists the captures of the shown day (and the previous day) and can show any of them. A request for time *t* returns the latest capture **at or before** *t* — never a later one (no future data); before the first capture of the stored range it returns "no capture".
- Replayed charts get no live gamma; the panel can open the stored captures of the mapped underlying for any time.
- **Capture schedule** (fix/residuals-hub2): captures continue while the desk runs, not only while a gamma view is open. Every 15 s the hub fetches each *scheduled* Schwab symbol whose last chain is ≥ 60 s old (the same per-symbol cap). Scheduled (≤ `settings.schwab.chainSchedule.maxSymbols`, default 6; 0 or `enabled: false` turns the schedule off), in this order: chains a gamma view used this run for markets still on the desk; for live Rithmic ES/MES/NQ/MNQ the ETF (SPY for ES, QQQ for NQ: Kevin, 2026-11-11; the `$SPX`/`$NDX` index chains are used only when `settings.schwab.indexChains` is `true`, and then only if today's capability check passed); US stocks/ETFs on the desk. Only while Schwab is connected; the schedule never logs in, subscribes no live option subset and asks no expiration list. **Futures options:** a market whose gamma view's mode is `cme` or `schwab-fop` (or `auto` on a live Rithmic future with no ETF chain, where options on the future are the only source) keeps that board after the view closes, once its result was in use, while the market stays on the desk and its source is connected (disconnected → board stopped, the keep stays, restarted fresh once connected; a board `auto` fell back to while Schwab was unavailable is not kept); the schedule computes it and captures ≤ 1 a minute (`CME-` / `SFOP-<future>`). **Worst case per minute:** Schwab chain requests ≤ 6 scheduled symbols + symbols of open gamma views outside them, each ≤ 1; futures-option boards add no per-minute requests (their stream/feed subscriptions are those of a watched board; a board restart after an error at most every 15 s (`schwab-fop`) / 60 s (`cme` options lookup), as while watched). The timer is cleared and boards released when the desk stops; a chain answer arriving after the stop is not saved.
- Only TradeDesk's own captures are used. Licensed historical options data and licensed related-market views stay outside (appendix). The time/strike GEX heatmap (E28) reads these captures (§17).

## 10. Hand-worked values (used by the tests)

| Case | Inputs | Expected |
|---|---|---|
| Call GEX | γ 0.05, OI 1000, m 100, S 100 | usd_1x 5.0e7; usd_1pct 5.0e5; units_1pt 5 000 shares |
| Put GEX, classic | γ 0.03, OI 2000, m 100, S 100 | usd_1x −6.0e7; usd_1pct −6.0e5; units_1pt −6 000; gross +6.0e5 |
| Modelled gamma | S = K = 100, IV 0.20, as-of 2026-10-01 20:00 UTC, PM expiry 2026-10-31 (16:00 EDT = 20:00 UTC) → T = 30/365 | γ = 0.0695484408 |
| Modelled gamma across DST | as-of 2026-11-02 20:00 UTC (15:00 EST), PM expiry 2026-11-06 16:00 EST = 21:00 UTC → T = 97 h / 8760 h | γ = 0.1895493115 (a fixed EDT offset would give 96 h → 0.1905340986) |
| Expired | PM expiry 2026-11-02, as-of 2026-11-02 20:59:59 UTC (15:59:59 EST) / 21:00:00 UTC | included (0DTE) / expired |
| AM settlement | expiry 2026-10-16 `A`, as-of 13:29 UTC / 13:30 UTC | included / expired |

## 11. Spot-repriced gamma, zero gamma and envelopes (F14.02 / E24, classic)

- **Model.** Stocks/ETFs/indexes: Black–Scholes gamma with carry r, q (default 0, 0); options on futures (`cme`, `schwab-fop`): Black-76 gamma, discount r (default 0). Each contract keeps its IV (sticky strike: Schwab `volatility`, or the Black-76 IV TradeDesk solved) and its time to expiry at the as-of time (§3, ACT/365F). Contracts without IV or valid OI are left out and counted.
- **Curve.** G(X) = Σ s·γ(X)·OI·m·X²·0.01 ($ per 1 % move), s = +1 call / −1 put (classic labelling, §7), on X = S × (1 ± 10 %) in 201 points. Roots: grid sign changes refined by bisection (60 steps). **Zero gamma** = the root nearest S (ties → lower); none → "none within ±10 %". **Regime at spot** = sign of G(S).
- **Envelopes.** From the classic net GEX profile of the same selection: Major Gamma Call = largest positive net strike, Major Gamma Put = most negative; Minor = the second of each (ties → lower call strike / higher put strike). Major envelope = [Major Put, Major Call] (sorted), Minor envelope likewise.
- **Not the same as** the cumulative-strike 0-cross (§7, TTD-V2) — both are shown, with different labels. Classified/advanced levels (observed positioning) are licensed-appendix rows and are not built.
- **Chart.** Levels `gzero`, `env_*` (default selection: nearest 2 expiries × 40 strikes) projected like the other levels; shown when the chart's gamma groups "Zero gamma" / "Major/minor gamma envelopes" are on.

## 12. Expiry and carry filters (F14.02)

- **Expiry:** nearest *N*, nearest *N* excluding 0DTE (`ex0dte`), 0DTE only, all ≤ 45 days, or one date (§5).
- **Carry window:** days to expiry within [min, max] (panel: 0–45, 0–1, 0–7, 2–7, 8–45), applied before the expiry choice.
- **Carry inputs:** the repricer's r and q (panel: 0/0, 4 %/0, 4 %/1.3 %, 5 %/0). They change §11 only; provider gamma and the TTD-V2 levels are unchanged.

## 13. Expected move (F14.05 / E26)

- **IV:** ATM IV = mean of the call and put IV at the strike nearest S (ties → lower) of the nearest selected expiry still open after the horizon (daily: ≥ 1 calendar day left; 30-minute: ≥ 30 minutes left).
- **Horizons:** h = 1/252 (daily) and 30/390/252 (30 minutes) — a 252-day trading year of 390-minute days. Move = S·σ·√h; bands S ± k·move, k = 1, 2.
- **Anchor:** the chain's as-of price S (the band moves with each chain); projected to futures like the other levels. A coverage band from the option market's IV, **not a probability guarantee**. Empirical calibration needs IV history (TradeDesk's own captures, §9) and is a later item.
- Hand values: S 100, IV 0.20 → daily 1.259882, 30-minute 0.349428.

## 14. CME futures options from Schwab's streamer (source `schwab-fop`)

- **Contract list.** Schwab has no futures-option chain request, so TradeDesk builds it: ES/NQ (MES/MNQ use the full-size options at the micro's price) — every weekday has one series: quarterly (3rd Friday of Mar/Jun/Sep/Dec: `ES`/`NQ`) > end of month (last weekday: `EW`/`QNE`) > weekly by weekday and occurrence n (Mon `EnA`/`QnA`, Tue `EnB`, Wed `EnC`, Thu `EnD`, Fri `EWn`/`QNn`). Expiry 15:00 America/Chicago (DST-exact). Only expiries exercising into the charted contract count (the first quarter month whose 3rd Friday is on/after the expiry); later ones are reported as on the next future. Other roots (CL `LO`, GC `OG`, ZN `OZN`, …): the standard option on the charted contract's month; expiry date from the stream's field 26. Holidays are not modelled: a series that is not listed simply never answers.
- **Symbols:** `./` + code + month code + YY + C/P + strike (no trailing zeros), e.g. `./E4DV26C6700` (reference §11.11, §12.1). Nearest 2 expiries × 40 grid strikes (ES step 5, NQ 10) nearest F (ties → lower) = 160 symbols, one ADD request; the grid re-centres when F moves 8 steps and rolls when a series expires.
- **Validation by the stream:** a symbol with no record 20 s after subscribing is counted *not listed* and unsubscribed; a record whose strike/type differs is dropped (mismatch); one whose underlying (field 24) is another future is dropped; a field-26 date that differs from the rule is counted, the rule's date is kept.
- **Fields read:** bid 1, ask 2, last 3, volume 8, quote/trade time 10/11, close 14, OI 18, mark 19, multiplier 22, settlement 23, underlying 24, strike 25, expiry 26, style 27, type 28, status 29, and the record's `delayed` flag.
- **Pricing:** price = mid of a two-sided, uncrossed quote; else mark; else last; else settlement; none → no IV. F = the charted future's live price (Rithmic or simulator). Black-76 IV by bisection (as the `cme` source); a contract whose own IV fails (price at/below intrinsic or above the bound — deep ITM) takes the other side's IV at the same strike and expiry (put–call parity) and is counted; otherwise no gamma. OI must be an integer ≥ 0 (zero kept). Multiplier: the record's, else the product's point value (ES 50, NQ 20).
- **Delayed data:** each record's `delayed` (true = NFL, typically delayed for futures options; false = real-time). The result and the panel badge show **REAL-TIME**, **DELAYED**, **MIXED** or **DELAY UNKNOWN**; delayed option quotes against a live F skew IVs and gamma, and the reason says so.
- **Pipeline:** the same levels (TTD-V2 method), profiles, coverage, §11–13 and §15 as the other sources; the panel's source selector "Schwab futures options (CME, streamed)" and the chart menu's source list choose it. Captured ≤ 1 a minute as `SFOP-<future>` (`cme`: `CME-<future>`) in the §9 store.
- **Rithmic (`cme`) lookup fix:** options are listed by product + expiry month (`options`, e.g. ES 202612 → the options on ESZ6), asked for the future's root and month and for the ES/NQ series codes of the nearest expiries; rows on another underlying are dropped; `chain` by the future's symbol (which lists nothing on Rithmic) is the fallback (the simulator answers it).

## 15. Option series and lower panes (F14.07 / E32 / E33)

- **Series.** One sample per chain capture, per New York day, built from the day's stored captures (§9): when a series is first used on a day it is seeded from **all** of that day's captures (Schwab `<SYMBOL>`; futures options `CME-` / `SFOP-<future>`; ≤ 1,500 samples kept), then each new chain adds one (Schwab: each fetch, ≤ 1/min; `cme` / `schwab-fop`: at most one a minute). Fields: t (as-of, ms), S, call/put volume increments, call/put OI, classic call/put/net/gross GEX ($ per 1 %), contract count. Contracts: all live standard ones ≤ 45 days (Schwab chain window; futures: the subscribed list).
- **Volume increments:** per contract between consecutive samples; a fall in session volume is a reset (increment = the new volume); a contract new since the last sample adds nothing; the first sample of the day has no increment (null, not 0).
- **Panes** (chart menu → Lower panes): **Call/Put Volume** (E32; per bar the sum of the increments of the samples in the bar: calls up, puts down), **Call/Put OI (RT)** (lines; the bar's last sample), **Option Summary (classic)** (E33; oscillator net ÷ gross classic GEX ∈ [−1, 1]; regime positive ≥ +0.1, negative ≤ −0.1, else neutral), **Summary GEX history** (classic net GEX). A sample belongs to the bar whose [start, next start) holds it, never an earlier one; bars with no sample stay empty. Session reset: a new series each New York day.
- **Licensed rows:** **Option Delta** and **classified Summary GEX** need classified option flow (licensed-data appendix, outside Complete); their panes exist and say so, drawing no data.
- **Replay and past days (no future data, DEFINITIONS C5).** A replayed market's gamma result has no levels, but carries the series of the replay position's New York day built from the stored captures at or before the replay clock (receive time; else last trade time): a capture later than the position is never read; seeking back drops the later samples. Capture key: the first with a capture that day at or before the position of index chain (ES/NQ, only when index chains are turned on), ETF/stock, `SFOP-`, `CME-<future>`. Request `gex-series` `{ id, from?, until? }` returns the series from captures in [from, until] (default: the day of the cap; ≤ 3 days; capped at now and at a replay's clock), each New York day starting fresh (its first increment null). Replay charts with an option pane watch the replay's gamma result (hub2); earlier New York days in a chart (live or replay) are asked for with `gex-series` and joined before the current series, capped at the data clock ([DEFINITIONS H2](DEFINITIONS.md#option-past-days), `feat/residuals-final`). Server option alerts on replays read the same replay series ([H3](DEFINITIONS.md#replay-option-alerts)).
- Hand-worked (tests): captures 09:31 / 09:34 / 09:41 EDT, S 100, call γ 0.05 OI 1,000, put γ 0.03 OI 2,000, call/put volume 10/20 → 25/22 → 5/30: rows cv/pv null/null, 15/2, 5 (reset)/8; net −1.0e5, gross 1.1e6, Summary −1/11 (neutral). At replay clock 09:35 only the first two are read.
- **Live subset flow** (chart residuals batch): when the gamma result carries the near-ATM LEVELONE_OPTIONS subset's per-minute flow (`liveOptions.flow`: unsigned call / put contract volume per minute), the Call/Put Volume pane draws it instead of the chain-sample increments — never both (the subset and the whole selection are different populations); the pane's label says which and from when.

## 16. Option presets and level groups (F19.04)

- Chart gamma level groups: call/put levels (TTD-V2, default on), zero gamma, major/minor envelopes, expected move (default off).
- Preset slots P1–P7 hold the seven option presets until the user assigns a template to the slot (right-click; "Clear slot" returns the preset): **P1 C/P Σ** expected-move bands · **P2 C/P L** call/put levels · **P3 GAMMA-P** Summary pane + zero gamma · **P4 GAMMA-E** envelopes + zero gamma · **P5 OI(RT)** call/put OI pane · **P6 GEX-P** net GEX column · **P7 GEX-H** Summary GEX history pane. Each toggles only its own part (from gamma off, only its group is shown); studies, drawings and other settings never change.

## 17. Step 11c — TD Hedging Profile and TD GEX Heatmap (classic; definitions in [DEFINITIONS](DEFINITIONS.md#options))

- **Code:** `src/core/hedging.mjs` (F14.04 / E29, `td_hedging_profile_classic_v1`), `src/core/gex-heatmap.mjs` (E28, `td_gex_heatmap_classic_v1`), `GexService.heatmapFor` (request `gex-heatmap`), gamma panel "Canvas view". Tests: `tests/own-studies-step11c.test.mjs`.
- **Hedging:** the panel's selection of the shown snapshot (live chain, chosen capture, or a replay's capture at or before its clock); Black–Scholes for Schwab chains, Black-76 for `cme` / `schwab-fop`; time to expiry as §3 (PM 16:00 New York = 15:00 Chicago; AM 09:30); units shares (stocks/ETFs) or futures (options on futures); ETF chains on NQ/ES also in futures = shares ÷ (ratio × point value). The panel reuses the profile while the chain reply, selection, carry, ratio and point value are unchanged, so a price change alone only moves its line. On a future shown on an ETF chain the ratio follows both prices, so the profile can be worked out again as often as each gamma result, about every 2 s; a standard chain is worked out again on each gamma result too, since each reply is a new chain, with the same answer while the ratio is unchanged.
- **Heatmap:** buckets [start, end) — a capture exactly at a bucket end belongs to the next bucket; strikes from each capture's own selection (expiry rolls follow); a capture without a recorded futures ratio keeps ETF strikes and is flagged; a replayed market is capped at its replay clock on the server.
- **On the price chart** (chart residuals batch, [CHART](CHART.md#options-on-chart)): the hedging profile as a price-pane side column (the definition's default selection and carry; grid prices projected onto the chart's ticks) and the heatmap as an overlay of the plot (tiles at projected prices; the chart's data clock caps both: no hindsight).
- **Capture store:** the §9 store (`runtime/options-chains/…`) is the chain-capture store DEFINITIONS names; step 11c adds per-contract provider delta, bid, ask and last (field-listed, older captures still read). Contract mark and Schwab's chain quote time are not in the chain read path (`schwab.mjs`) and are not stored.

