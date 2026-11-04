# Instrument reference, capabilities, overlay scales and contract policy

Rules for F17.01, F17.02, F17.03, F17.05, F18.05 and F01 (reference step 10a, October 22, 2026). Code: `src/core/reference.mjs`, `src/core/capabilities.mjs`, `src/core/overlay.mjs`, `src/core/contract-policy.mjs` (none is a replay-engine source), UI in `src/desk/context.ts` (picker), `src/desk/instrument-info.ts` (details) and `src/desk/panels/scanner-panels.ts` (scanner, correlation). Tests: `tests/desk-reference-step10a.test.mjs`.

**Precedence.** Live reference data (Rithmic `REF`/`INC`, Schwab instrument fields) always wins over TradeDesk's built-in table. The built-in table (`PRODUCTS` in `src/core/instrument.mjs`, `SERIES` in `reference.mjs`) is TradeDesk's own transcription of the exchanges' published contract rules; it is not checked against a source at run time, and every value derived from it is labelled so.

<a id="contracts"></a>
## Contracts and expiries (F17.01)

- **Last trading day** (estimated): each product's published rule applied to weekdays only — TradeDesk has no exchange holiday calendar (an external blocker). Rules: ES/NQ/RTY/YM and micros, FDAX/FESX: third Friday; CL: 3 business days before the 25th of the prior month (4 if the 25th is not a business day); MCL: one more; NG: 3 business days before the 1st; RB/HO: last business day of the prior month; GC/SI/HG: third-last business day; ZT/ZF: last business day; ZN/ZB/UB: 7th business day before the last business day; ZC/ZS/ZW: business day before the 15th; 6E/6J/6B/6A: 2 business days before the third Wednesday (6C: 1); BTC/MBT: last Friday; FGBL: 2 exchange days before the delivery day (the 10th or next). Known consequence: around holidays the estimate can be one day late (CL Jan 2027 → 22 Dec 2026 here; the 25th is Christmas, so the exchange date is earlier). Reference data replaces the estimate whenever it is present, and the basis is always shown ("est." / "reference data").
- **One-digit years.** The nearest listed contract with that digit, bounded ahead by the product's listing horizon (`SERIES[root].years`, a TradeDesk estimate). Ambiguous when a contract that expired within the last year and a live one ten years later share the symbol (CLZ5 in October 2026: Dec 2025 expired or Dec 2035). Reference data settles it; otherwise the picker refuses to choose and offers the reference lookup or the two-digit form (CLZ25). Two-digit years are exact.
- **Expired contracts** stay selectable (history, replay) and say "expired".
- **Unknown exchange / root.** An exchange outside CME, CBOT, NYMEX, COMEX, EUREX, ICE, CFE, US, or a root outside the table: reported, nothing mapped; tick, point value and expiry come only from reference data. A known root on another venue (ES on CBOT) is reported, never remapped.

<a id="search"></a>
## Picker and search (F17.01)

Every row shows symbol, description, asset (future, option on future, option, stock, ETF, index, spread), venue and contract (month/year, or right/strike/expiry) with badges: exact, expired, several venues. Order: exact matches, live by expiry, expired last. "Contracts…" (or shift-click on a product button) browses a product's cycle months with estimated last trading days, the latest expired one and the front marked, and "Listed contracts from <source>" asks the source for its reference rows. The typed text is selected only when it names one exact contract (or a US ticker on US): a product code, an ambiguous year, a symbol on several venues among the results or an unknown symbol is not selected and the reason is shown (before step 10a, the raw text was added silently). ⓘ opens the details.

<a id="ticks"></a>
## Tick tables, prices and units (F17.02, F01)

- **Exact arithmetic.** Prices, ticks and money use exact rationals (`src/instruments.mjs`); float tick sizes from the table are converted through their decimal text (1/64 = 0.015625 exactly).
- **Variable tick.** Rithmic `INC` rows `[firstPrice, firstOperator, lastPrice, lastOperator, increment, precision]` become half-open bands `[from, to)`; a price on a boundary belongs to the band above. Moving up uses the band containing the price, moving down the band just below it (5.00 − 1 tick = 4.95 with 0.05 below 5.00 and 0.25 from 5.00). Tick counts sum band by band (4.00 → 6.00 = 20 + 4 = 24 ticks). An off-grid price is refused, never rounded. The desk's market engine still keeps the single smallest increment as its grid (unchanged; `server/desk/market.mjs` belongs to another lane), so band-aware counts are available to panels through these helpers.
- **Fractional notation.** Treasuries: points'32nds with the fraction of a 32nd — tick style `112'16.5`, CME compact `112'165` (ZF quarters `'162`/`'167`, ZT eighths digits 1 2 3 5 6 7 8); typed `112'16.5`, `112'165`, `112-16+` and `112.515625` are the same exact price. A negative value keeps its sign on the whole (`-0'16` = −16/32; before step 10a the desk printed `-1'16`). Grains: cents'eighths (`445'2` = 445.25) is accepted as input; the desk displays grains as decimals.
- **Tick value** = tick × point value, exact: ZN $15.625, ZT/ZF $7.8125, CL $10, 6E/6J $6.25, ES $12.50, SI $25, RB $4.20, FDAX €12.50. Variable-tick instruments: per band. Money is shown with its currency, at least 2 decimals and more only when the value needs them.
- **Quantity.** Futures and options: contracts (lot 1); stocks/ETFs: shares (round lot 100); indexes: no tradable quantity. Notional = price × point value × quantity.

<a id="capabilities"></a>
## Capability and rights matrix (F17.03)

Per source and asset, each capability is yes · if entitled · conditional · not used (offered by the provider, not by TradeDesk) · no · synthetic · as recorded · unknown, with its reason. Provider facts (from LIVE_PROTOCOL, PROVIDER_ADAPTERS, SCHWAB_TRADER_API_REFERENCE):

| | Rithmic futures | Schwab stocks/ETFs | Schwab futures | Schwab pairs | Simulator |
|---|---|---|---|---|---|
| Trades / aggressor | yes / yes (blank side stays unknown) | no (level 1: cumulative volume only) | no (level 1: cumulative volume only) | no (last is the midpoint of bid and ask) | synthetic |
| Level 1 quotes | yes | yes | yes | yes (no sizes: Schwab says 1,000,000 for all) | synthetic |
| Market by price (level 2) | if entitled (refusal shown as rp) | with `level2Permissions` (the account has it): NYSE_BOOK and NASDAQ_BOOK added together per price (an exact duplicate quote counted once), shown at most once a second, with each level's market makers — two exchanges' displayed books, not the whole market ([LIVE_PROTOCOL](LIVE_PROTOCOL.md#schwab-books)) | no (Schwab has no book for futures) | no | synthetic |
| Market by order, order ids | conditional: only when R\|Trader Pro is not an aggregator (`AGG`), and entitled | no | no | no | synthetic |
| Sequence / gap contract | no (desk detects gaps) | no | no | no | no |
| History | trade back-fill, minute/daily bars | minute/daily bars, no trades | minute/daily bars, no trades | none: a chart holds what the desk has seen | synthetic |
| Greeks / OI | OI from stats; options on the future need the CME options entitlement (Greeks modelled) | chains with provider Greeks/OI | OI from level 1; options on the future from Schwab's stream (a gamma panel source) | none | synthetic |
| Corrections | not supplied | not applicable | not applicable | not applicable | synthetic |
| Real time | yes | SIP when entitled, otherwise NFL (delayed or exchange subset; quote field `delayed`) | as the quote says (`delayed`); real time when sampled | as the quote says (`delayed`); real time when sampled | — |

Observed facts override the table: an aggregated route turns MBO off, a market's MBO/book seen ready turns it on, a refused price book turns depth off. A replay is "as recorded" for everything the source could send. Desk features list what they need (footprint: trades + side; DOM/heatmap: depth; iceberg: MBO + order ids + trades; gamma: Greeks/OI; candles/VWAP: trades or bar history …) and are **enabled**, **limited** (depends on an entitlement/route, synthetic or recorded) or **disabled** with the missing capabilities and their reasons. Shown in the instrument details and as the scanner's Data column (`T S Q D M H G`, lower case = conditional, `·` = not available; hover for the reasons). DOM/chart panels are other lanes; they can call `featureState` (not wired in this batch).

<a id="overlay-scales"></a>
## Overlay scales and coordinated discovery (F17.05)

Correlation panel scales: **% change** and **indexed = 100** from the first bucket where every instrument has a price (the anchor time is shown); **own price scales** (each in its own units, no comparability implied); **mapped by ratio** (others × base anchor ÷ their anchor, factor and anchor time shown, base price units); **mapped by FX** (a user-supplied rate with its currency pair, source and as-of time; refused without them, refused when the pair does not match the instruments' currencies or none differs; a rate older than the window is flagged as a fixed rate). Returns-correlation is unchanged. **On a chart (Overlay Symbol, `feat/residuals-final`):** chart menu → *Overlay symbol…* draws a second instrument with the same scale modes ([DEFINITIONS H6](DEFINITIONS.md#overlay-symbol)): % change, indexed and ratio on the chart's price scale by the anchor factor (each mode's numbers in the label), own price scale on its own high / low, FX by a stated rate; a replay chart overlays only a market of the same replay. Discovery: the scanner's ⇄ sends a row to the correlation panels of its link group (opens one when none is open), "Compare top 6" sends the sorted visible rows, and the correlation panel's "From scanner" takes them; the correlation panel has its own link-group selector.

<a id="contract-policy"></a>
## Option contract policy (F18.05)

Each part has a basis; what is not known stays unknown.

- **Equity/ETF (OCC standard):** American, physical (shares), 100 shares, expiry 16:00 New York on the expiry date (docs/OPTIONS.md §3). **Adjusted** (OCC root with a digit, e.g. AAPL1; the provider's non-standard flag; a provider multiplier ≠ 100): multiplier and deliverable only from the provider, never assumed 100 shares.
- **Index classes** SPX, NDX, RUT, VIX (AM: settle on the expiry day's opening prices, 09:30 New York) and SPXW, XSP, NDXP, RUTW (PM, 16:00 New York): European, cash, multiplier 100. An unknown index class gets no exercise style or settlement.
- **Options on futures:** deliver one future (multiplier = the future's point value unless the provider says otherwise, which marks it adjusted); exercise style is contract-specific (quarterly vs weekly/end-of-month classes) and not assumed; a date-only expiry has no instant (no midnight, no 15:00); a reference time is converted only with a stated zone (the zone of Rithmic's `expirationTime` is not documented here, so it is not converted).
- **Expired?** With an instant: as-of ≥ instant. With only a date: unknown from the date's start in UTC+14 to its end in UTC−12.
