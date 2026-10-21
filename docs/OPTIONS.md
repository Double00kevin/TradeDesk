# Options profiles, GEX and as-of history — rules

Written October 21, 2026 for branch `feat/options-step8a` (F14.01, F14.03, F14.13, E21, E22, E27). These are TradeDesk's own conventions; no vendor equivalence is claimed. Code: `src/core/gex.mjs` (calculations, shared by server and panel), `server/desk/gex.mjs` (sources, captures), `server/desk/schwab.mjs` (chain read path), `src/desk/panels/gamma-panel.ts` (panel). Tests: `tests/options-profiles.test.mjs`. Levels for the chart (call resistance, put support, 0-cross, …) keep the TTD-V2 method in [LIVE_PROTOCOL](LIVE_PROTOCOL.md) unchanged.

## 1. Sources and contract identity

| Source | Chain | Gamma | Volume | Multiplier / deliverable |
|---|---|---|---|---|
| `schwab` | TradeDesk's own Schwab chain request (80 strikes, expirations ≤ 45 days), stocks, ETFs and index options | provider gamma; if missing, modelled from the provider IV (§4) | provider `totalVolume` (session to date) | provider `multiplier` (standard 100 shares); deliverable in shares |
| `cme` | Options on the future from the Rithmic feed (needs CME options entitlement; the simulator offline) | Black-76 from quote mid (last/settlement fallback), r = 0 | not tracked (shown as "no volume") | the future's point value; deliverable 1 future |

Each contract keeps: option symbol, underlying, expiry date, settlement style (P = PM, A = AM), put/call, strike, multiplier, non-standard flag, gamma and where it came from (provider / modelled), IV (decimal), open interest, volume, and the chain's as-of time. Sources stay distinct: the panel names the source, and a Schwab ETF chain projected onto a future says so.

**Futures from ETF chains.** NQ/MNQ use QQQ, ES/MES use SPY (TTD-V2 projection: futures price = ETF strike × futures last / ETF last). Profile values stay in the ETF's units (shares, ETF spot); only the price axis is projected. **What CME futures-options data would add:** options on the future itself (no ratio or basis error), exposures in futures contracts and futures dollars, settlement-based OI per CME contract, and the CME expiry calendar (weeklies, EOM, quarterly). Without the entitlement, the `cme` source reports "no options listed … (or not entitled)" and Schwab ETF/index chains are the supported path.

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
- **Gamma:** provider gamma if finite and ≥ 0 (Schwab sends −999/NaN when it has none); else **modelled** with Black–Scholes gamma at r = 0, q = 0 (= Black-76 with F = spot) from the provider IV (Schwab `volatility` ÷ 100, valid when > 0) and §3's time to expiry; else **no gamma** — the contract still counts for OI/volume profiles but not for gamma-weighted ones. Modelled counts are shown.
- **Partial chains:** for the selected strikes the panel shows strikes with both call and put, call-only and put-only counts, and marks the selection *partial* when any strike lacks a side or any selected expiry has no rows.

## 5. Selection (F14.01)

- **Source:** automatic, Schwab, or options on this future (existing selector).
- **Expirations:** nearest *N* (default 2, TTD-V2), 0DTE only, all within 45 days, or one listed date. Expired contracts never count.
- **Strike range** per expiration: nearest *N* strikes to spot (ties → lower strike; default 40, TTD-V2), within ± *p* % of spot, or all fetched strikes.
- The chart's gamma levels and GEX column keep TTD-V2's near2_40 selection; the panel's choices apply to the panel's profiles and activity levels.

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

- Dollar gamma per contract: γ × OI × m × S², S = the chain's underlying price **at the as-of time, the same S for every strike** (never the strike, never a later price).
- **Units:** `usd_1pct` = × 0.01 — dollars of delta change for a 1 % move (panel default); `usd_1x` = no 0.01 — per 1.00 (100 %) move (TTD-V2 units; the chart's levels and GEX column); `units_1pt` = γ × OI × m / u — shares/futures per 1.00 point. Scaling never changes level choices.
- **Position (sign) models:** `classic` = +calls / −puts, the conventional assumption that dealers are long the calls and short the puts customers trade — a labelling convention, not observed inventory; `gross` = all positive (size of exposure regardless of side). Net per strike = call + put under the chosen model.
- **Cumulative strikes vs spot repricing:** the 0-cross level is where the running sum of net GEX across ascending strikes changes sign, at the fixed as-of S. A spot-repricing zero-gamma level (re-evaluate every contract's gamma at hypothetical prices) needs a repricer and belongs to E24 / branch `feat/options-step8b` (wave 2); it is not computed here.

## 8. Activity levels (E22)

From the selected profile and weight: Call #1–#3 (largest call value), Put #1–#3 (largest put magnitude) and Total #1–#3 (largest call + put magnitude). Zero values never rank. Ties: larger value, then nearer to spot, then lower strike. Levels are projected like the profile and shown with their weight and unit ("Call OI #1").

## 9. As-of history (F14.13)

- Every Schwab chain TradeDesk fetches (at most once a minute per symbol while a gamma view is open) is stored as `runtime/options-chains/<SYMBOL>/<New York date>/<capturedAt>.json.gz` (format `v: 1`, packed rows with the fields in §1). Days older than 30 are pruned; nothing else is deleted. Write failures are reported in the result, never silently retried.
- The panel lists the captures of the shown day (and the previous day) and can show any of them. A request for time *t* returns the latest capture **at or before** *t* — never a later one (no future data); before the first capture of the stored range it returns "no capture".
- Replayed charts get no live gamma; the panel can open the stored captures of the mapped underlying for any time.
- Only TradeDesk's own captures are used. Licensed historical options data and licensed related-market views stay outside (appendix). The time/strike GEX heatmap (E28) is a later wave.

## 10. Hand-worked values (used by the tests)

| Case | Inputs | Expected |
|---|---|---|
| Call GEX | γ 0.05, OI 1000, m 100, S 100 | usd_1x 5.0e7; usd_1pct 5.0e5; units_1pt 5 000 shares |
| Put GEX, classic | γ 0.03, OI 2000, m 100, S 100 | usd_1x −6.0e7; usd_1pct −6.0e5; units_1pt −6 000; gross +6.0e5 |
| Modelled gamma | S = K = 100, IV 0.20, as-of 2026-10-01 20:00 UTC, PM expiry 2026-10-31 (16:00 EDT = 20:00 UTC) → T = 30/365 | γ = 0.0695484408 |
| Modelled gamma across DST | as-of 2026-11-02 20:00 UTC (15:00 EST), PM expiry 2026-11-06 16:00 EST = 21:00 UTC → T = 97 h / 8760 h | γ = 0.1895493115 (a fixed EDT offset would give 96 h → 0.1905340986) |
| Expired | PM expiry 2026-11-02, as-of 2026-11-02 20:59:59 UTC (15:59:59 EST) / 21:00:00 UTC | included (0DTE) / expired |
| AM settlement | expiry 2026-10-16 `A`, as-of 13:29 UTC / 13:30 UTC | included / expired |
