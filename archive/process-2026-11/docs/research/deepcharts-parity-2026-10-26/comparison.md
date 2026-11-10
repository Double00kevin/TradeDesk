# Capability comparison — DeepChart Pro, DeepDOM, DeepGamma vs TradeDesk (main 4439267) — October 26, 2026

Part of the [DeepCharts parity research](README.md). Vendor facts come only from the official pages inventoried in this
folder (file named per row); TradeDesk facts come from `PROJECT.md`, `docs/ACCEPTANCE.md`, `docs/OPTIONS.md`,
`docs/STUDIES.md`, `docs/DEFINITIONS.md` and the acceptance status, classified per [tradedesk-evidence.md](tradedesk-evidence.md):
**A** accepted on the desk · **B** built, harness PASS, acceptance pending (live / Schwab / Kevin / recording) · **D** PARTIAL ·
**E** unresolved decision · **F** BLOCKED, licensed-data appendix · **G** excluded by product decision (execution).
"Match" means the same user-facing capability exists; it never claims equal numbers, since the vendor publishes no
formulas or defaults for most studies (see each inventory's "Documentation sufficiency").

**Two different questions are answered in this file.** §0 answers *equivalence*: for every vendor study, does TradeDesk
reproduce the vendor's user-facing behaviour and calculation? §1–§4 answer *workflow presence* with the detail of each
difference. The §0 verdict governs when the two seem to disagree: a "=" in §1–§4 means the workflow exists, not that the
numbers would match.

### Equivalence classes (§0)

| Class | Meaning | What it rests on |
|---|---|---|
| **CE — confirmed functional equivalence (by documentation)** | The vendor documents the behaviour and parameters, the calculation is a public standard or arithmetic the vendor states, TradeDesk implements that calculation with the same parameters available, and TradeDesk's output is verified against independent references (TA-Lib, hand-worked examples, re-derivation from recordings). With the same data and settings the numbers are expected to agree. | Documentation on both sides plus TradeDesk's checks. **Not demonstrated side by side with the product: no such comparison has ever been run.** |
| **CD — comparable but materially different** | Same purpose and a similar display, but the method, inputs, parameter set or outputs differ so that numbers or signals differ. | Both definitions readable. |
| **M — missing** | A documented vendor study or named control with no TradeDesk counterpart. "M (licensed)" = needs data TradeDesk does not have (appendix). | Vendor documentation. |
| **U — unverifiable** | The vendor does not document the method (and often the defaults); TradeDesk holds its own definition (Kevin, October 21) or nothing. Equivalence can be neither claimed nor refuted from documents. | — |

Legend for the *Parity* column in §1–§4 (workflow presence only): **=** the documented workflow exists in TradeDesk ·
**≈** exists with a documented difference · **−** a named part is missing (listed) · **×** not in TradeDesk and not
planned (reason given) · **?** could not be judged from the documentation.

## 0. Equivalence verdict per vendor study

Counts (120 vendor studies: DeepChart Pro 82 = 31 conventional + 39 context / flow + 12 Deep; DeepDOM 19; DeepGamma 19):

| Product | CE | CD | M | U | Total |
|---|---|---|---|---|---|
| DeepChart Pro conventional (31) | 27 | 2 | 0 | 2 | 31 |
| DeepChart Pro context, flow, inspection (39) | 14 | 22 | 1 | 2 | 39 |
| DeepChart Pro Deep Indicators (12) | 3 | 3 | 1 | 5 | 12 |
| DeepDOM indicators and Deep indicators (19) | 9 | 8 | 0 | 2 | 19 |
| DeepGamma Desktop + Web (19) | 2 | 2 | 13 (licensed) | 2 | 19 |
| **All** | **55 (46 %)** | **37 (31 %)** | **15 (12 %)** | **13 (11 %)** | **120** |

Platform workflows (bar types, drawings, replay, templates, DOM ladder analysis columns, heatmap, journal) are judged in
§1–§4; the missing platform controls are listed in the assessment. The "verified" column names TradeDesk's strongest
evidence for the row (A accepted on the desk; B pending; D partial; F appendix) — it is evidence about TradeDesk's own
definition, never about agreement with the vendor.

### 0a. DeepChart Pro — conventional (31)

| Vendor study | Class | TradeDesk (verified) | Why |
|---|---|---|---|
| Aroon Oscillator, Aroon Up/Down, ADX, Awesome Oscillator, Bollinger Bands, Chaikin A/D, CCI, Donchian Channel, Ichimoku, Linear Regression, MACD, Momentum, Moving Average, Parabolic SAR, ROC, RSI, Standard Deviation, Stochastic, William%R | CE | studylib, TA-Lib exact or converged (A) | Public formulas; vendor parameters (lengths, MA types Simple / Exponential / Triangular / Weighted, levels) all available; TradeDesk documents its seeding differences (EMA, ATR bar 0, RSI 50 on no change). Vendor article defects (inverted Aroon levels, W%R scale) are documentation, not calculation. |
| ATR | CE | `atr` Wilder / SMA / EMA (A) | Standard; the vendor's "Display Mode ticks / periods" and "Indicator Model" are undefined (display only). |
| Keltner Channel | CE | `keltner` EMA / SMA, ATR / range (A) | Vendor ATR length unstated; both forms available. |
| KST | CE | Pring weights 1/2/3/4, SMA signal (A) | Vendor lists the four ROC / average lengths without weights; Pring's is the public standard. |
| Pivot Points | CE | classic / Fibonacci / Camarilla / Woodie, session / week / month (A) | Vendor variant unstated (classic assumed); custom reference timeframe exists in both. |
| Price Movement Levels | CE | base open / prior close / custom time, percent or tick step, grow (A) | Same documented controls; formula base ± k·step. |
| Super Trend, Super Trend Difference | CE | public form; close as "current price" (A) | Vendor publishes settings 10 / 3, not the formula; the public definition is one. |
| Tillson T3 | CE | six EMAs, volume factor (A) | Standard. |
| Regression Channel | CD | residual σ or max-deviation band (A) | Vendor adds a Zig Zag-oriented mode and trend colours; band basis unstated. |
| Zig Zag | CD | ticks / percent / ATR reversal, confirmed swings only (A) | Vendor's third mode (Highest-Lowest lookback) and the 38.2 / 50 / 61.8 / 75 % retracement lines are missing; confirmation / repaint rule unstated by the vendor. |
| Inverse Cyber Cycle | U | `icycle` Ehlers form + `icycle2` two-line, own (A) | Vendor gives Smoothing Alpha and two cycle lengths, no formula. |
| ADR Target | U | own targets from mean range (D: label controls) | Vendor shows a label; whether target lines are drawn, and the anchor, are unstated. |

### 0b. DeepChart Pro — context, flow and inspection (39)

| Vendor study | Class | TradeDesk (verified) | Why |
|---|---|---|---|
| Absolute Levels | CE | `tdabsolute` grid + custom + extremes (A) | Vendor: two typed levels; TradeDesk is a superset. |
| Annotations Overlay | CD | `tdnotes` typed notes list (A) | Vendor imports any other chart's indicator annotations by Chart / Indicator ID; TradeDesk only carries typed notes (link groups and the Inspector cover the cross-chart case differently). |
| Auction Gap Tracker | CD | `tdagap` session-open gap fill (A); `tdunfinished` (A) | Vendor's "auction gap" = a run of consecutive levels with zero aggressor volume on one side (an unfinished-auction run), with triggered zones and a time filter. Different concept; partly covered by Unfinished Auction. |
| Bar POC | CD | `tdbarpoc` volume / bid / ask / delta basis, naked extension (A) | Missing: auto std-dev filter, "stop on close beyond" variant, duration label, separate RTH settings. |
| Big Trades | CD | F10.02 / F10.03 bubbles, trailing 99.5 % auto threshold, grouping by aggressor id (A) | Vendor's auto threshold comes from an offline "Big Trades Analysis" tool (method undocumented) and it draws zones from big trades; TradeDesk's threshold is a trailing percentile and draws no zones. |
| Candlestick Bar | M | — | A second candle series of another bar type (Minutes / Vol Bars / Range) over the chart. |
| Confluence Identifier | CD | `tdconfluence` greedy clusters of desk levels, ≥ 3 types (B: gamma members) | Vendor clusters VBP profile levels (POC / VA / peaks / valleys / delta imbalances of up to 3 profiles), Zig Zag swings and 38.2–75 % retracements within a tick sensitivity, graded by count; TradeDesk clusters session / IB / VWAP / POC / gamma / ORP levels. Different sources and grading. |
| Delta % Highlight | CE | `tddeltapct` (A) | Δ% = delta ÷ volume × 100 (vendor undocumented but standard); vendor has a max bound, TradeDesk a volume floor and side filter. |
| Delta Bar | CE | `tdcvd` delta mode with intrabar high / low (A) | Same arithmetic; vendor draws candle / OHLC / body of the delta, TradeDesk histogram / line / band. |
| Delta Cumulative Candlestick | CE | `tdcvd` CVD mode, session / none / week reset (A) | Same; vendor's moving average with deviation bands on the CVD is not built (minor). |
| Delta Cumulative Histogram | CE | `tdcvd` histogram (A) | Same. |
| Divergence Detector | CD | `tddiv` vs session CVD / RSI / Deep Delta at confirmed swings (A) | Vendor compares price swings with raw **volume** and / or cumulative delta, evaluates at tick / N seconds before close / close, and labels VD / DV / VDD; TradeDesk has no volume mode and no evaluation-timing choice. |
| Dynamic POC | CD | `dpoc` developing POC / VA of the reset session (A) | Vendor: POC of a **rolling** window of N minutes or bars with three % envelopes; TradeDesk: session-developing with VA, no rolling window. |
| FVG Identifier | CD | `fvg` / `tdfvg` three-bar gaps, 50 % mitigation, fill (A) | Same detection; vendor adds min / max size in ticks, configurable % breakout, daily reset, max bar extension. |
| Gap Detector | CD | `gaps` session gap; `tdgap` bar-to-bar, shrinking zone (A) | Vendor: percent or tick threshold, whole-bar trigger; TradeDesk: tick threshold only; vendor's gap definition unstated. |
| Imbalance Rejector | CD | `tdimbrej` stacked zone revisited and rejected within 3 bars (A) | Vendor: a diagonal imbalance at a bearish candle's high / bullish candle's low with a swing lookback marks the bar; TradeDesk: zone-and-return model. |
| Imbalance Tracker | CD | `tdimbtrack` ratio, minimum volume, stacked rows, diagonal / horizontal, zero policy (A) | Vendor thresholds are "Minimum Imbalance %" and "Minimum Volume **Diff**" (a difference), TradeDesk's are a ratio and a minimum side volume; zones' fresh / triggered states match. |
| Important Levels | CD | `tdimportant` prior session H/L/C/POC/VA, open, current, overnight, custom (A) | Missing prior **weekly / monthly** levels, prior VWAP and the ETH / RTH / custom time filter inside the study. |
| Market Profile (TPO) | CE | F09.06 TPO letters / blocks, composite / last N / custom, split, VA, single prints, IB (A) | TPO counting is standard; vendor's shifted-POC zones and "sensitivity" peaks are extras; vendor VA method unstated (TradeDesk's stepping rule documented). |
| Market Statistics | CD | `tdmstats` cumulative rates / ratios / quality (A) | Same name, different study: the vendor's is a frequency-bucket helper (AVG / Dev of order sizes per range) for choosing thresholds. |
| On Candle Stats | CE | `tdcandlestats` (A); statistics grid COT (A) | Values are the bar statistics; the vendor's COT High / Low definition equals TradeDesk's (cumulative delta from the last high / low to the close). |
| Overlay Chart | M | `tdoverlay` is an HTF overlay of the same symbol (A) | The vendor's is a **second instrument with its own bar type** (incl. Renko / P&F) in a pane or on the chart. Not built. |
| Overlay Symbol | CE | Overlay Symbol own scale / % / indexed / ratio / FX (B: history) | Vendor draws the other symbol's bars on the chart's timeframe; TradeDesk's own-scale mode does the same, plus normalised modes. Delta colouring / volume width of the overlay: not built (minor). |
| Overlay Timeframe Candlestick | CE | F07.06 HTF boxes / column / vertical, forming candle dashed (A) | Same aggregation; vertical line on close exists (vertical mode). |
| Overlay Timeframe Highlight | CD | F07.06 (A) | Missing per-HTF-candle volume / trade summaries and projected range-target lines. |
| Ratio Highlight | U | `tdratio` top / bottom ratio, own (A) | Vendor's Ratio High / Low formula and lookback are not published. |
| Session Imbalance | CE | Initial Balance study: window, high / low / range, multiples extensions, rule input (A) | The vendor's "Session Imbalance" is an initial-balance study (first N minutes H / L / mid, 50 % / 100 % extensions, alerts); TradeDesk's IB study covers it (mid line not confirmed). TradeDesk's own "Session Imbalance" study is a different thing (documented). |
| Session Marker | CD | `sessmark` boundaries (A); Sessions panel segments (A) | Vendor marks Asian / European / USA sessions with H / L, open / close, imbalance range, shading, open marker and (v16) VWAP; TradeDesk draws boundaries only. |
| Shift Candle | U | `tdshift` own (A) | Vendor's "Trinity" logic is undocumented. |
| Speed of Tape | CD | `tdspeed` units per bar second (A) | Vendor: units per fixed N-second interval drawn as bull / bear candles with min / max / std-dev filters; TradeDesk: per chart bar. |
| Speed of Tape (Instant) | CD | `tdspeedi` 1 s window at 250 ms samples, p95 burst (A) | Vendor: rolling N seconds (default 10), last 3 bars, coloured by delta sign. |
| Stop Spotter | CD | `tdstops` sweep through a pool, p95 size, follow-through (A) | Vendor's is a bar-pattern filter with **published defaults** (delta % 25, volume 1 500, increase 500, body 6 ticks, horizontal delta 60, 200 % imbalances × 2, 15 s to close); combination logic unstated. Different model; the vendor's could be added as a variant. |
| Swing Point | CE | `swing` / `tdswing` fractal L / R, confirmed at i + R (A) | Same rule; vendor's "Filter Swing" undocumented. |
| Text on Chart | CE | `tdtext` (A) | Same. |
| Unfinished Auction | CE | `tdunfinished` both sides traded at the extreme (A) | Same detection ("bad high / low"); daily reset and stop-at-wick exist as end options. |
| Volume | CD | Volume pane colour by delta / side / direction / plain, average (A) | Missing seconds-based volume, peak / absorption markers with alert, delta-range and slope backgrounds. |
| Volume Swing | CD | `tdvolswing` per-leg volume / Δ / duration / ticks / per tick (A) | Missing NOE / NOR labels, trend bands, level lines, histogram modes. |
| Volume/Delta Sprint | CD | `tdsprint` 10 s burst ≥ 3 × 30-min median, ⚡ (A) | Vendor's is a rolling sum of volume / delta over Length bars with smoothing (a histogram), not a burst detector. |
| VWAP Envelopes | CE | `vwapx` rolling seconds / minutes / orders, σ or % envelopes (A) | Same; vendor's "Daily" rolling window semantics and σ basis unstated. |

### 0c. DeepChart Pro — Deep Indicators (12)

| Vendor study | Class | TradeDesk (verified) | Why |
|---|---|---|---|
| Deep Delta | U | E01 size ranges and magnitude bands, four units incl. Order (A) | The vendor never says whether a range filters by execution size or by the bar's delta magnitude (its two pages read both ways); TradeDesk built both readings. Equivalence of numbers cannot be judged. |
| Deep Pattern Builder | CD | E12 rule tree, many inputs; E13 / F15.05 simple costs (A / B) | Rule side: TradeDesk broader (AND / OR tree, study-of-study, footprint / MBO / option inputs) vs 4 conditions × 4 inputs. Simulation side: vendor has stop / trailing / targets / break-even / expiration / multiple entries; TradeDesk has fees / slippage / fill rule / delay / partial fills and bar or print exits. |
| Deep Print (Footprint) | CD | E02 / F09.01–F09.03 (A) | Cells, modes, grouping, size filter, imbalances, dominant side, POC, VA: equivalent. Missing: Volume Cluster, Pull Back, Single Print marker on the footprint, per-bar Ratio text, multi-column (up to 4) layouts. |
| Deep Profile | CE | E03 / F09.04 latest / each / composite / visible / ranges, split windows (A) | Standard volume-by-price; merge / split is a different UX for the same composites. |
| Deep Profile Swing | CD | E04 Zig Zag legs: ticks / percent / ATR (A) | Vendor swing types (Left-Right bar, Highest-Lowest, Reversal absolute / tick) and a VWAP-swing mode differ from TradeDesk's reversal legs. |
| Deep Profile Values | CE | E05 `tdprofvals` POC / VA / VWAP / nodes (A) | POC / VA / VWAP standard; node detection differs (vendor "sensitivity" undefined vs TradeDesk prominence) — that part U. |
| Deep Stats | CE | E06 statistics grid (A) | Values listed by both; COT definitions equal; vendor's Bar / High / Low Ratio and Effort formulas unstated (those cells U). |
| Deep Trades (MBO classes ○ ● ■ ◆) | M | E07 appendix; R2 execution structure single / block / sweep on aggressor + passive ids (A) | Large passive (■) and aggressive-into-large-passive (◆) classes need the passive order's size at execution; the vendor says Rithmic L1 suffices, and TradeDesk's hub already carries aggressor and passive order ids per print — a data check, then Kevin's decision. |
| Deep V-Tracker | U | E08 TD Pace & Pressure, own (A) | Vendor: modes Strong / Medium / Weak, labels PC / PE / AC / AE; no method. |
| Deep Wall | U | E10 TD Wall, own (A) | Vendor: ES only, no settings, no method. |
| Deep-M Effort (NQ) | U | E09 TD Effort zones, own (A) | Vendor: pre-optimised, logic not user-modifiable, no method. |
| Deep-M IVB | U | E11 TD Opening Range Projections, own (B) | Vendor: "statistically derived" projection / protection / exit levels, no method. |

### 0d. DeepDOM (19)

| Vendor study | Class | TradeDesk (verified) | Why |
|---|---|---|---|
| Absorption | CD | E17 server absorption rule, settable parameters (A) | Vendor parameters (max ticks, max orders, max ms, minimum volume) are documented without a formula; TradeDesk's rule has different parameters (traded quantity vs price progress). |
| Big Trades (Deepdom) | CD | DOM Big Trades column, bubbles (A) | As DeepChart Big Trades; vendor "Iceberg" input unit not offered. |
| Book Speed | CD | DOM / chart book-speed pane: book updates per second (A) | Vendor measures **book levels consumed** per period (seconds or tick reversal); TradeDesk measures update rate. |
| Cumulative Iceberg/Stop | CD | E19 ledger (A) | Same accumulation idea, but it sums each platform's own detectors (vendor's stop reconstruction is proprietary). |
| Cumulative Volume Delta | CE | DOM CVD strip with size filter, Filtered CVD (A) | Same. |
| Delta Bar | CE | DOM Delta Bar strip (A) | Same. |
| Important Levels (Deepdom) | CE | DOM Lvls column (A) | Vendor: session high / low / open only; covered. |
| POC Dynamic | CD | DOM POC column: developing POC / VA, 3 previous POCs (A) | Vendor: rolling N-minute POC with up to three σ bands. |
| Session Imbalance (IB levels) | CD | IB study on charts (A); DOM S.Imb column holds TradeDesk's own definition (A) | IB high / low / mid with 50 % / 100 % extensions on the **DOM** is not confirmed built. |
| Spread Bid/Ask | CE | DOM spread strip, chart spread pane, alert via rules (A) | Same quantity. |
| Stop Run | U | E18 inferred stop runs, settable (A) | Vendor: "proprietary algorithms" from Rithmic depth; parameters documented, method not. |
| Volume | CE | DOM VP column plain / split (A) | Same. |
| Volume Profile | CE | F11.04 up to four DOM profiles, VA, nodes (A) | Same. |
| Volume Swing | CD | DOM V.Swing column (A) | Vendor histogram value modes, all-in-one and sign modes not built. |
| VWAP + Envelopes | CE | DOM VWAP column, periods, three envelopes (A) | Same. |
| Deep Delta (Deepdom) | U | DOM Deep Delta strip (A) | As 0c. |
| Deep Iceberg | CE | E14 native iceberg: same passive id refilled, size history, evidence (A) | Vendor documents exactly this rule (repeated replenishment of the same passive order ID); timeout and filters comparable. Synthetic (new-id) hypothesis is TradeDesk's extra. |
| Deep Liquidity Scan | CE | E16 depth-weighted bid / ask, flat / linear / exponential, EMA, peak / last, min order age (A) | Vendor: Normal / Exponential, Last / Peak, smoothing seconds, Fresh / Persistent level mode ↔ TradeDesk's minimum order age. Weighting formulas unstated by the vendor; same construction. |
| Deep Reload | CD | E15 TD Reload removal / reload / band, auto threshold, trend filter (A) | Vendor describes totals and pull values over "a short period" without the window or band rule; TradeDesk's rule is specific; numbers will differ. |

### 0e. DeepGamma Desktop and Web (19)

| Vendor study | Class | TradeDesk (verified) | Why |
|---|---|---|---|
| Option Profile ("Gamma Profile - OI", C/P Σ, GAMMA-P) | CE | E21 / F14.01 weights volume, OI, γ×V, γ×OI, net / call-put / by expiry (B: Schwab) | Vendor states the per-strike definitions (volume × gamma, call − put, EOD OI × gamma); same arithmetic. Different options data source, so numbers differ even when the method is equal. Missing extras: rolling M1 / M5 / M15 / M30 lines, peak lines, ≤ 91-day window (TradeDesk ≤ 45). |
| Option Volume | CE | E32 Call / Put Volume pane (B) | Contracts equal in kind; premium and futures-equivalent units not built. |
| Option Levels ("Put & Call Walls") | CD | E22 Call / Put / Total #1–#3 by weight (B) | Vendor ranking rule and Zero Gamma placement unstated; triangle strength marks and extension modes not built. |
| Option Summary | CD | E33 net ÷ gross oscillator with regime (B) | Vendor shows raw net GEX with regime bands on price; TradeDesk normalises. |
| Option Envelopes ("Gamma Bands") | U | E24 spot-repriced zero gamma, major / minor envelopes (B) | Vendor's derivation of Zero / Major / Minor from the per-strike series is undocumented. |
| Option Expected Move | U | E26 daily / 30-min ATM-IV bands (D: calibration) | Vendor IV source and formula unstated ("roughly 70 %" for 1σ). |
| GEX Profile, GEX Heatmap, GEX Profile Hedging, Option Levels Advanced ("Gamma Levels"), Option Envelopes Advanced, Option Summary Gex ("Total GEX Summary"), Option Big Flows, Option Delta | M (licensed) | E27 / E28 / E29 exist as **classic** OI-modelled versions, labelled; E23, E25, E30, E31, E34 appendix | Vendor: CBOE participant / market-maker data, SPX only, 1-minute; models undocumented (also U). TradeDesk's classic views are honest equivalents of the vendor's *classic* class, not of these. |
| Net Flow, Market Maker Pressure, Market Maker Sentiment, Dynamic Walls, Exhaustion Detector (Web only) | M (licensed) | E35–E39 appendix | Licensed inputs and proprietary models (also U). |

## 1. DeepChart Pro — chart construction and platform

Sources: [deepchart-indicators-2.md](deepchart-indicators-2.md) (Price Chart Settings, Templates), [deepchart-deep-and-platform.md](deepchart-deep-and-platform.md) (Price Settings, Chart Window, Replay, keyboard, themes, database), [changelog-roadmap.md](changelog-roadmap.md) (v15, v15.6, v16).

| Vendor capability (source) | TradeDesk row(s) | Class | Parity | Difference / note |
|---|---|---|---|---|
| Bar types: Seconds, Minutes, Daily, Weekly, Monthly, Range, VolBar (target + reversal), Volume, Trades, Delta, Renko, Point & Figure (Price Settings) | F06.01, F06.02, F06.03 | A (live history parts of F06.01 B) | = | Every type built and accepted on the recording; day/week/month on live Rithmic history still to accept. |
| Display types: Candlestick, Line, OHLC, Candlebody, Hidden, Equi-Volume (width ∝ volume), Delta-Volume (colour ∝ delta) | F06.05 | A | = | |
| Countdown timer, % change vs previous close, price line, session start line | F06.06 | A | = | TradeDesk adds progress for non-time bars and halted/closed inference. |
| ETH / RTH session toggle; Custom Time Session; Exclude auction prints | F09.08, F18.02 | A / B | = | Auction include/exclude per study is built; PL-MARKET-STATE live pending. |
| Days to Load; tick database by default, optional minute database for long history | F06.01 history window, F06.04 | B | = | Tick history of up to 5 earlier sessions through Rithmic `replayTrades`; minute history band labelled. Live acceptance pending. |
| Continuous contract: None / Date / Volume / Adjusted Date / Adjusted Volume; Symbol Rollover tool | F18.03, F17.01 | B | = | Roll table, back/ratio adjustment, roll marks; needs live history to accept. |
| Chart grouping across windows (sync, attach, detach); Compact tabs; Group mode | F07.04 link groups, F19.01 Dockview, pop-outs | A | = | |
| Navigation: wheel/drag, auto scroll, go to latest, Y-axis drag/scroll, zoom range | F06.07 | A (BUD-INPUT B) | = | |
| Crosshair, Global Viewfinder (crosshair across charts of the same instrument), Crosshair Window (per-bar OHLC, volume, trades) | F07.04, F07.05, Inspector | A | = | |
| Drawing objects: H/V line, horizontal radius (ray), line, parallel lines, rectangle, text, Fib retracement, Fib projection, price fan, volume profile, buy/sell calculator; pencil freehand, rectangle mid-line, lock, clone, hide-all (v15) | F07.01, F07.02, F07.07 | A | − | Missing: pencil freehand, lock, hide-all toggle, rectangle mid-line (cosmetic); Buy/Sell calculator replaced by the reward/risk measurement by decision (F07.07). |
| Tool Config presets; Drawing Tools From Other Chart; Import/Export Annotation; drawing Alert | F07.02 styles, F07.03 copy/import/export, F08.08 drawing alerts | A / B | = | Roll transforms on paste are built (F07.03, recording ESH7 pending). |
| Templates (per chart) and Workspaces (whole layout), local or cloud; v16 shared OF/Pro templates and tier workspaces; Deep Templates with symbol presets (NQ 4 ticks, GC 3, ES 1; Big Trades thresholds) | F19.03, F19.04, F19.01 | A | − | Local versioned libraries exist; **no shipped starter template/workspace pack** with per-symbol defaults (a docs/config item, Kevin's call). No cloud sync (local by design). |
| Custom app themes (v16), 6 built-in themes, 5 languages, 4 notification voices | F19.05 | A (monitors B) | − | English only; one chime (see alerts). |
| Keyboard shortcuts: General/Chart categories, record/delete | F19.04 | B | = | |
| Screenshot modes (auto save / dialog / copy / both), CSV export | F19.06 | A | = | |
| Replay Tick Data: date/time, play, pause, speed presets, x400, manual speed, play/pause hotkey; previous sessions only | F15.01, F15.02 | A | = | TradeDesk replays its own recordings with keyframe seeks (keyframe ≤ 2 s, forward ≤ 20 s accepted); speed presets 0.5×–1000× (replay panel); pacing is accepted at 10× only (PL-REPLAY-PACING), faster rates are unmeasured. |
| Local MBO/tick storage while running, no provider backfill; Migrate/Compress (−90 %); delete data per symbol | F15.06, recorder, D07 retention | A / B | ≈ | Same recording model; gzip segments + keyframes; retention 30 days / 50 GB; no per-symbol delete command (operator deletes files). |
| Historical (EOD) feed source | Schwab daily history (F18.04), Rithmic history | B | ≈ | Equities EOD via Schwab; futures via Rithmic history; no third-party EOD feed. |
| Data feeds: Rithmic (L1/L2, R\|Trader Pro plug-in), dxFeed, CQG, IB; free 15-min delayed dxFeed | Rithmic via R\|Trader Pro; Schwab | — | × | D03: no new data spending; one Rithmic owner. |
| Trading: chart trading, Advanced DOM click map, OCO, orders window, portfolio, risk manager, trade copier, SIM accounts, order-rate limits | — | G | × | Analysis only (never live order execution). |
| Performance Analysis (strategy report: P&L, drawdown, run-up, % winners, trade list, equity curve, time analysis by hour / day / month / year) | F16.01–F16.05 journal (ledger, drawdown, exposure; equity by trade, P&L by entry hour, daily results drawn in the panel); F15.05 backtest report with its equity curve | B (journal: Kevin's CSV; backtest E13 accepted) | ≈ | Equity curves and the by-hour view exist. Missing only: by-day / by-month / by-year breakdowns of journal results and any time breakdown of backtest hits (minor). |
| Diagnostic report (version, OS, CPU, RAM, ping); RAM readout; Contact Support | Read-only diagnostics | A | = | |
| Finder Window mirror → Annotations Overlay by Chart/Indicator ID | Annotations Overlay `lib:tdnotes`, Inspector | A | ≈ | Different mechanism (indicator library copy), same outcome. |
| Single-stock futures (v16) | F17.04 generic registry | B | = | Any symbol the feed carries; PLL-ADD pending. |
| 0.015 s refresh / 0.25 s DOM refresh (marketing) | BUD-FRAME, BUD-DATALAT, FLUSH 50 ms | A on replay, B live | ? | Vendor numbers have no method; TradeDesk's are measured budgets. |
| Roadmap (not released): C# custom indicators, marketplace, Deepchart Web beta/stable, Mac beta, monthly billing | Runtime tools API 2 (F19.07, A) | A | ≈ | TradeDesk already runs installable runtime tools and study modules; no marketplace (not a goal). |

## 2. DeepChart Pro — studies (75 "Indicators" + 12 "Deep Indicators")

Sources: [deepchart-indicators-1.md](deepchart-indicators-1.md), [deepchart-indicators-2.md](deepchart-indicators-2.md), [deepchart-deep-and-platform.md](deepchart-deep-and-platform.md). Every vendor name below is already a retained TradeDesk inventory row unless marked **new**.

### 2a. Conventional studies (31 vendor articles ↔ 31 TradeDesk conventional names)

Aroon Oscillator, Aroon Up/Down, ADR Target, ADX, ATR, Awesome Oscillator, Bollinger Bands, Chaikin A/D, CCI, Donchian, Ichimoku, Inverse Cyber Cycle, Keltner, KST, Linear Regression, MACD, Momentum, Moving Average, Parabolic SAR, Pivot Points, Price Movement Levels, ROC, Regression Channel, RSI, Standard Deviation, Stochastic, Super Trend, Super Trend Difference, Tillson T3, William%R, Zig Zag.

| Finding | TradeDesk | Class | Parity |
|---|---|---|---|
| All 31 names exist with the vendor's documented parameters (lengths, MA types Simple/Exponential/Triangular/Weighted, levels, secondary axis) | `--suite studies` ST-* checks against TA-Lib / hand formulas | A (30), D (ADR Target: label controls) | = |
| Vendor defaults are stated for only ~12 of the 31 (e.g. RSI 14/70/30, Stochastic 14/3/3, Keltner 21/2, T3 14/0.618, PSAR 0.02/0.20); several articles contradict themselves (Aroon levels inverted, W%R scale, T3 factor) | TradeDesk defaults documented in docs/STUDIES.md | — | ? numbers: not comparable without the vendor's formulas |
| Zig Zag: 38.2/50/61.8/75 % retracement lines off the last swing | Zig Zag study: ticks / percent / ATR reversal; no retracement lines (Fib retracement is a drawing) | A | − retracement lines |
| Moving Average / Super Trend / Session Imbalance / Shift Candle / Stop Spotter / Volume: per-study sound + popup with custom message | Study alerts as Pattern Builder rules on any study output; one chime, toast text fixed | A | − custom sound file / message per rule |
| Regression Channel oriented by Zig Zag swings | Regression Channel max-deviation band | A | − Zig Zag mode (minor) |

### 2b. Context, flow and inspection studies

| Vendor study (source) | TradeDesk row | Class | Parity | Difference / note |
|---|---|---|---|---|
| Absolute Levels | Absolute Levels `lib:tdabsolute` | A | = | |
| Annotations Overlay | Annotations Overlay `lib:tdnotes` | A | ≈ | see §1 |
| Auction Gap Tracker (min tick vol, threshold, consecutive zeros, triggered zones, v16 time filter + session auto-reset, sound alert) | Auction Gap Tracker `lib:tdagap`; Unfinished Auction `lib:tdunfinished` | A | ≈ | Vendor's "auction gap" is an unfinished-auction run of zero-volume levels; TradeDesk splits it into TD Auction Gap (session gap fill) and TD Unfinished Auction (levels). Time filter: TradeDesk session reset / custom window. |
| Bar POC (manual / auto std-dev filter, extended lines till touch or close, duration timer, RTH settings) | Bar POC `lib:tdbarpoc` (volume / bid / ask / delta basis, naked POCs extended until traded, K newest) | A | − | Extension until traded exists (naked option). Missing: auto std-dev filter, "stop on close beyond" variant, duration-on-extension label. |
| Big Trades (manual / "Big Trades Analysis" auto thresholds, zones, text, hover, DOM variant) | F10.02, F10.03, DOM Big Trades | A | ≈ | Auto threshold = trailing 99.5th percentile (TradeDesk) vs an offline weekly analysis tool (vendor). Zones from big trades: not built. |
| Candlestick Bar — **new**: overlay a second series of another bar type (Minutes / Vol Bars / Range) | F07.06 HTF overlay (time-based) | A | − | Non-time overlay series not built (minor). |
| Confluence Identifier (3 VBP profiles + Zig Zag + retracements, tick sensitivity, graded zones) | Confluence Identifier `lib:tdconfluence` (≥ 3 source types, gamma levels as sources) | B (gamma members with Schwab) | ≈ | Different source set (TradeDesk: session levels, VWAP, POC/VA, IB, gamma); vendor: profiles, swings, retracements. |
| Delta % Highlight; Delta Bar; Delta Cumulative Candlestick / Histogram (session reset, average with deviations, zero line) | `lib:tddeltapct`, `lib:tdcvd` (delta / CVD / histogram modes, resets) | A | = | |
| Depth of Market article (Advanced DOM) — analysis columns: pull/stack, BT/AT, Offers (order count), Volume/Delta/Bid-Ask profiles resettable or daily, Number of Levels, full depth (v15.6), multiple profiles + reorder (v16) | F11.01–F11.04 | A (F11.03, F11.04); B live (F11.01, F11.02, F11.05, F11.06) | = | Execution columns excluded (G). |
| Different Types of Input Data: Volume / Order (MBO) / Aggregate (parent order by aggressor id) | F08.02 executions vs aggregate trades; "Order" unit from the per-order feed; R1 grouping by aggressor id | A | = | Same three units. |
| Divergence Detector (volume / delta / both; tick, seconds-to-close or close; Zig Zag modes; sound) | Divergence Detector (RSI/MACD/CCI/Momentum or Deep Delta vs swings; regular/hidden) | A | ≈ | TradeDesk compares indicators; vendor compares raw volume / cumulative delta; no "seconds to close" evaluation timing. |
| Dynamic POC (rolling N minutes / bars, three % envelopes) | Dynamic POC `dpoc` (developing POC / VA of the reset session) + DOM POC column | A | ≈ | TradeDesk's is session-developing, not a rolling window; no % envelopes. |
| FVG Identifier (min/max ticks, % breakout fill, daily reset, v15.6 colours) | FVG Identifier (library + TD 50 % mitigation) | A | = | |
| Gap Detector (percent / tick; whole-bar trigger) | Gap Detector (session + TD bar-to-bar) | A (F08.09 live history B) | = | |
| Imbalance Rejector (% min, diagonal depth, lookback, markers) | Imbalance Rejector `lib:tdimbrej` | A | = | |
| Imbalance Tracker (diagonal; v15.6 horizontal + delta-% horizontal; fresh/triggered zones; v16 time filter; sound + popup) | Imbalance Tracker `lib:tdimbtrack`; F09.03 same-price comparison | A | = | Horizontal = TradeDesk same-price mode. |
| Important Levels (prior days/weeks/months H/L/O/C/mid/POC/VA/VWAP; Skip Last; ETH/RTH/custom time filter; v15.6 time filtering) | Important Levels `lib:tdimportant` (prior day, overnight, prior POC/VA); Pivot Points / PML weekly, monthly | A | − | Missing: prior **weekly/monthly** H/L/O/C, prior **VWAP**, time filter inside the study. |
| Market Profile (TPO: letters/blocks, composite/multiple/custom, split, developing/shifted POC, VA, peaks/valleys, summary, session filter, merge/split) | F09.06 TPO, IB, single prints/tails, split scrolling, custom windows | A | = | |
| Market Statistics — **definition differs**: a threshold-picking helper (frequency of volume / order / aggregate / POC sizes in range buckets, AVG and Dev per day) | Market Statistics `lib:tdmstats` (rates, ratios, quality per TradeDesk definition) | A | ≈ | Same name, different purpose. The vendor's helper = "what size is unusual for this symbol". TradeDesk's percentile auto-threshold (F10.03) and the statistics grid cover the need differently. |
| On Candle Stats (volume, delta, trades, extension, COT, ratio; anchor by price slope / delta sign; v15.6 duration) | On Candle Stats `lib:tdcandlestats`; statistics grid F09.07 | A | = | |
| Overlay Chart (second instrument, own bar type incl. Renko / P&F, delta colouring); Overlay Symbol (same timeframe, volume width) | Overlay Symbol (second instrument on the price pane or its own scale: %, indexed, ratio, FX); Overlay Chart `lib:tdoverlay` is the same instrument's higher period (not a second symbol) | A / B (history) | − | A second instrument with **its own bar type / timeframe** is not built (Overlay Symbol follows the chart's bars). Same-name study differs: TradeDesk's Overlay Chart is an HTF overlay. |
| Overlay Timeframe Candlestick; Overlay Timeframe Highlight (range targets, per-HTF volume/trade summary, candle cap, previous-bar values); Overlay Timeframe Vertical (v16) | F07.06 HTF boxes, column, vertical mode, newest-N, prior values extended | A | − | Per-HTF-candle volume/trade **summary text** and **range target lines** not built. |
| Session Imbalance — vendor = Initial Balance (first N minutes H/L/mid, 50 % / 100 % extensions, per-level alerts) | Initial Balance study (F09.06: RTH/ETH anchor, 1–240 min, IB on TPO, range extensions; rule/alert input R3); TD Session Imbalance `lib:tdsessimb` is a different (own) definition | A | = | Covered by the IB study; TradeDesk's "Session Imbalance" name holds a different study (documented as TradeDesk's own). |
| Session Marker (Asian / European / USA: H/L, open/close, imbalance range, shaded background, open marker; v16 VWAP, Multiple/Single, extension) | Session Marker (ETH/RTH/week/month boundaries); Sessions panel Globex segments (Asia / London / US / Post); session levels; VWAP | A | − | Per-segment **H/L levels and shading on the chart** with the segment's VWAP not built as one study (pieces exist). |
| Shift Candle ("Trinity" logic, undocumented) | Shift Candle `lib:tdshift` (own definition) | A | ≈ | Vendor logic undisclosed; TradeDesk definition is its own by decision. |
| Speed of Tape; Speed of Tape (Instant) | Speed of Tape, Instant (bar / instant, p95 burst dots, DOM line) | A | = | |
| Stop Spotter (defaults documented: delta % 25, volume 1500, body 6 ticks, horizontal delta 60, 200 % imbalances; seconds-to-close; contract calculator) | Stop Spotter (pools, p95 size, follow-through) | A | ≈ | Different (own) definition; vendor's is a bar-pattern filter, TradeDesk's is a sweep/pool model. |
| Swing Point (left/right bars, filter) | Swing Point (strict L/R, provisional hollow, TD lines) | A | = | |
| Text on Chart; Templates and Workspaces | `lib:tdtext`; F19.03 | A | = | |
| Unfinished Auction (bad high / bad low, daily reset, stop at wick touch) | Unfinished Auction `lib:tdunfinished`, UA tracker | A | = | |
| Volume (6 background modes, seconds-based volume, peak/absorption markers with alert, average volume line) | Volume pane (delta / side / direction / plain, no-side option, simple average) | A | − | Missing: **seconds-based volume mode, absorption markers with alert, delta-range background**. |
| Volume Swing (per-leg volume / delta / trades / per-tick / extension labels, NOE/NOR, trend bands, levels) | Volume Swing (per-leg volume, Δ, duration, ticks; DOM V.Swing) | A | − | NOE / NOR labels and trend bands not built. |
| Volume/Delta Sprint (rolling length, smoothing) | Volume/Delta Sprint (own: 10 s vs 30-min median, ⚡) | A | ≈ | Own definition. |
| VWAP Envelopes (rolling n days / minutes; σ or %) | Rolling / anchored / session VWAP, envelopes | A | = | |

### 2c. Deep Indicators (12)

| Vendor study | TradeDesk record | Class | Parity | Difference / note |
|---|---|---|---|---|
| Deep Delta (classic / multi-range up to 4; Volume / Aggregate / Trades / Order; thresholds, markers, shadows) | E01 Deep Delta (four ranges, units incl. Order, magnitude bands, shadows, thresholds; chart, DOM, rules) | A | = | |
| Deep Pattern Builder (4 conditions × 4 inputs, math ops, AND/OR/advanced, Calculate on Close, Imbalance Filter, plot modes; simulation: Market / Half Bar / Ticks from Close entry, multiple entries, entry expiration, stop, trailing stop, multiple targets, break-even; Autotrading → Execute Backtest; report) | E12 Pattern Builder (AND/OR tree, study / footprint / statistics / MBO / option / own-study inputs, provisional rule, held-out split); E13 / F15.05 backtest (fee, slippage, touch / trade-through, delay, partial fills, exit after N bars or triggering print) | A (E13); B (E12 desk check) | − | Rule logic is broader in TradeDesk. **Backtest exit model** lacks fixed stop / multiple targets / trailing stop / break-even / entry expiration / multiple entries (a defined scope item: F15.05 was decided as "simple settings" on October 17; extending it is a scope decision). |
| Deep Print (Volume / Ask-Bid / Delta / Delta+Total; Profile or Box; input units; auto/manual grouping; coloration modes; imbalance options; Volume POC / Delta POC; Value Area; Single Print; Ratio; Volume Cluster; Pull Back; alerts with minimum volume; up to 4 columns side by side; v15 sizing; v15.6 zoom) | E02 / F09.01–F09.03 footprint (modes, boxes/histograms, grouping, size filter, zero policies, dominant side, POC, colours per part, hover disclosure) | A | − | Missing on the footprint: **Volume Cluster** highlight, **Pull Back** marker, **Single Print** marker (TradeDesk has it on TPO), per-bar **Ratio text** (Ratio Highlight study exists), **multi-column** side-by-side footprints in one chart (TradeDesk: several linked charts). |
| Deep Profile (Volume / Bid-Ask / Delta / Delta+Total; Latest / Multiple / Composite / Visible / Custom; Splitted / Triple time filters; merge/split; peaks/valleys) | E03 / F09.04 (latest, each of N, composite, visible, typed/drag ranges, floating; RTH split / custom window) | A | = | |
| Deep Profile Swing (per-swing profiles, swing types, VWAP swing) | E04 Profile Swing (Zig Zag legs: ticks / percent / ATR) | A | = | Swing VWAP mode: not built (minor). |
| Deep Profile Values (POC developing / shifted, VA, peaks/valleys, VWAP + bands, summary, timetable) | E05 Profile Values `lib:tdprofvals`; profile levels F09.05 | A | = | |
| Deep Stats (≈ 20 per-bar values incl. COT H/L/Bar, ratios, effort; thresholds colour cells) | E06 Deep Stats = statistics grid F09.07 (COT %, rates, ratios; thresholds via Pattern Builder) | A | = | |
| Deep Trades (MBO classes ○ aggregated ● single large ■ large passive ◆ aggressive-into-passive; needs MBO; **Rithmic Level 1 is sufficient**) | E07 (appendix, BLOCKED) — but R2 "TD execution structure" (single / block / sweep, passive orders by aggressor + passive ids, PR #16) is built on the tape | F | ≈ | **The appendix premise should be re-checked:** the vendor states Rithmic L1 carries what it needs, and TradeDesk's hub already reads aggressor and passive order ids per print (F10.01, PR #15). Whether ■ / ◆ (large passive / aggressive-into-large-passive) can be derived from those ids is a data question for Kevin's decision, not a licence. |
| Deep V-Tracker (Acceleration / Slowdown / Exhaustion; Pressure / Absorption levels PC / PE / AC / AE; intensity; alerts) | E08 TD Pace & Pressure (intensity, acceleration / slowdown / exhaustion marks, pressure / absorption levels with invalidation; rule input) | A | ≈ | Own definition; vendor model undisclosed. |
| Deep Wall (ES only; passive walls; alert; no documented settings) | E10 TD Wall (candidate / confirmed, absorbed ratio, held / broken / pulled; DOM outline) | A (E10 "held" look open) | ≈ | Own definition. |
| Deep-M Effort (NQ, 40-range; zones + tuned MA; alerts) | E09 TD Effort zones | A | ≈ | Own definition; per-instrument calibration remains (data). |
| Deep-M IVB (RTH opening range 15/30/60; projection / protection / exit levels; zones; daily bias summary) | E11 TD Opening Range Projections (15/30/60, quantile levels) | B (≥ 20 sessions of history, live) | ≈ | Own definition; needs Rithmic history to accept. |

## 3. DeepDOM

Source: [deepdom.md](deepdom.md).

| Vendor capability | TradeDesk row | Class | Parity | Difference / note |
|---|---|---|---|---|
| Heatmap: MBP / MBO source per chart, Min. Volume (MBO), Exclude Market Maker; one hour of history by default, > 1,000 levels, RAM-only, Historical Depth hours; "24-hour backfill" (pricing) | F12.01, F12.02 (palettes, log/√/linear, saturation, side rule, depth limit, 250 ms–1 min buckets, MBP/MBO per level) | A | − | Exclude Market Maker: licensed (appendix). **Server backfill: none** — TradeDesk shows only what it recorded (same limit the vendor states for MBO; the vendor backfills MBP depth from its servers). |
| Fresh vs persistent liquidity (order age) | E16 TD Liquidity Scan minimum order age (per-order feed); heat columns by source | A | ≈ | Age classes exist in the scan, not as a heatmap colour mode. |
| Volume Bubbles (Ask/Bid / Delta / Volume modes, filters, √ / log / linear, std-dev, 2D / 3D, grouping modes) | F10.02 bubbles (volume / delta / split, execution + visual filters, √ / linear / log) | A | ≈ | No 3D (cosmetic); grouping by aggressor id instead of price/time modes. |
| Advanced Time & Sales (dual filters, colour coding, audio alerts per filter) | F10.01 tape filters, grouping, detail line; F08.08 large-order rule alerts | B live | ≈ | Per-filter audio: one chime. |
| Big Order Highlight (two size tiers on heatmap and DOM Levels) | F11.02 min order size; TD Wall; heatmap "Book levels drawn" | B / A | − | **Two-tier large-order highlight** on heatmap / DOM not built as such. |
| DOM Levels modes: MBP / Biggest MBO / MBP with Bigger MBO | F11.02 MBP or MBO, MBO queue panel | B live | − | **Largest single order per level** column not built. |
| Market Structure meters: Regime, Near Liquidity, Far Liquidity | E20 TD Regime + TD Liquidity Tracker; E16 scan (depth-weighted, peak / last) | A | ≈ | Own definitions. |
| Replay to the second, multi-symbol (Ctrl), previous sessions only; backtester; automated journal | F15.01, F15.02, E13, F16 | A / B | = | |
| DeepDOM indicators (15): Absorption, Big Trades, Book Speed, Cumulative Iceberg/Stop, CVD, Delta Bar, Important Levels, POC Dynamic, Session Imbalance, Spread Bid/Ask, Stop Run, Volume, Volume Profile, Volume Swing, VWAP + Envelopes | The 15 DOM catalog names, every one BUILT and accepted (FL-DOM-* checks) | A | = | Vendor's DOM "Session Imbalance" = IB levels; TradeDesk's DOM S.Imb column holds its own definition, and the DOM VWAP / levels columns carry the session levels. Spread alert (level in ticks, inhibition) ↔ TradeDesk spread strip (alert via rules). |
| Deep Indicators (4): Deep Delta, Deep Iceberg (order-id replenishment, timeout, active line, alert threshold), Deep Liquidity Scan (levels, normal / exponential, last / peak, smoothing, fresh / persistent, delta), Deep Reload (auto / manual totals, pull value, levels, trend filter) | E01, E14 (native / synthetic evidence, model inspection), E16, E15 | A | = | |
| Refresh defaults 50 ms chart / 300 ms T&S; time zone setting; themes; .wav alert profiles; sim account; Scanner and Correlations windows; templates per tool; work plans | FLUSH 50 ms; chart Time zone exchange / computer / UTC; themes; Scanner (B), Correlation (A); F19.03 | A / B | − | Custom alert sound files: not built. |
| Pricing: $39/month; Windows only; shared Volumetrica Bridge | $0 | — | — | context only |

## 4. DeepGamma Desktop and Web

Sources: [deepgamma.md](deepgamma.md), [changelog-roadmap.md](changelog-roadmap.md) (v16, blog). TradeDesk: `docs/OPTIONS.md`, PROJECT E21–E39, F14.

**Catalog closeout check.** The vendor's desktop help center lists exactly 14 studies and the Web help center 19 (the same 14 plus Dynamic Walls, Exhaustion Detector, Market Maker Pressure, Market Maker Sentiment, Net Flow). This confirms the mapping inferred in the [October 22 closeout draft](../../handoff/2026-10-22-catalog-closeout-draft.md) (14 + 5), and resolves its two "to confirm" titles: "Put & Call Walls" = Option Levels with the Call/Put Σ source (Web quick-bar "Call / Put Levels"), and "Total GEX Summary" = Option Summary Gex (E34). "Gamma Levels" in the MM Suite = Option Levels Advanced (E23). "DeepGamma Chain" appears only on the pricing page and is unverifiable.

| Vendor study (D = desktop, W = web) | Input class (vendor) | TradeDesk record | Class | Parity | Difference / note |
|---|---|---|---|---|---|
| Option Profile (D, W): call / put volume, volume × gamma, EOD OI, OI × gamma by strike; expiration filter 0DTE … ≤ 91 d / All; carry; peaks; rolling M1/M5/M15/M30 snapshots; summary; stack | ordinary chain | E21 / F14.01 (weights gex, oi, volume, γ×OI, γ×V; net / call-put / by-expiry; nearest N, 0DTE, all ≤ 45 d, one date; carry window) | B (Schwab RTH) | ≈ | Expiry window capped at **45 days** (vendor ≤ 91 d); **rolling-snapshot lines and peak lines** on the profile not built (captures exist every minute, so they can be drawn). |
| Option Levels (D, W; "Put & Call Walls"): top strikes by Gamma(C−P) / Call-Put Σ / OI(EoD) / Gamma(OI); triangle strength; extension till interaction / end; sessions; static Zero Gamma line | ordinary chain | E22 / F14.02 (Call / Put / Total #1–#3 activity levels; zero gamma; TTD-V2 call / put levels) | B | ≈ | Triangle-count strength marks and extension modes not built. |
| Option Envelopes (D, W; "Gamma Bands"): Zero / Major / Minor gamma from volume × gamma or OI × gamma | ordinary chain | E24 / F14.02 (spot-repriced zero gamma, major / minor envelopes, expiry / carry filters) | B | ≈ | Vendor derivation undocumented; TradeDesk's is its own (documented, OPTIONS §11). |
| Option Expected Move (D, W): daily / 30-minute, 1σ / 2σ, IV-based | ordinary chain | E26 / F14.05 (daily / 30-min, ATM IV, 1σ / 2σ; calibration ledger) | D (calibration needs ≈ 4 weeks of captures) | = | Vendor IV source and formula not stated. |
| Option Volume (D, W): call / put contracts, premium or futures-equivalent; split / stacked | ordinary chain | E32 / F14.07 Call/Put Volume pane (contracts; near-ATM live flow) | B | − | **Premium** unit not built. |
| Option Summary (D, W): session net GEX oscillator with regime colours, marker bands on price | ordinary chain | E33 / F14.07 Summary (net ÷ gross ∈ [−1, 1], regime) | B | ≈ | TradeDesk normalises; vendor shows raw net; regime background on the price pane not built. |
| GEX Profile (D, W), GEX Heatmap (D, W), GEX Profile Hedging (D, W), Levels Advanced (D, W; "Gamma Levels"), Envelopes Advanced (D, W), Summary Gex (D, W; "Total GEX Summary"), Big Flows (D, W), Option Delta (D, W) | **CBOE participant / market-maker flow, SPX only** | E27, E28, E29 exist only as TradeDesk's **classic** versions (OI-modelled, labelled "not observed"); E23, E25, E30, E31, E34 appendix | B / F | × (classified branch) | TradeDesk's E27 / E28 / E29 are honest classic equivalents of the vendor's *Gamma Profile / Option Summary* class, drawn as profile / heatmap / hedging views; they are **not** the vendor's MM-data studies. Parity here needs a licensed CBOE Open-Close feed (Kevin: licensing / spending decision). |
| Real-time OI estimate "OI (R.T.)" from Open-Close flows (vendor blog: error 5.1 % → 3.0 %; 46 % → 9.7 % day before expiry) | classified flow | OI(RT) pane = provider OI (prior day's OCC figure) | B | × | Needs the same licensed flow. Label stays "OI as supplied". |
| Net Flow, Market Maker Pressure, Market Maker Sentiment, Dynamic Walls, Exhaustion Detector (W only) | classified flow; models undisclosed | E35–E39 appendix | F | × | Licensed and proprietary; no documented model to implement. |
| Option Chart host: New → Option Chart on ES-CME / NQ-CME; Templates bar C/P Σ, C/P L, GAMMA-P, GAMMA-E, OI (RT), GEX-P, GEX-H with right-click settings (v16) | — | F19.04 preset slots P1–P7 with the same seven names, right-click assign / clear, toggle own part | B (Schwab) | = | |
| SPX refresh every 1 minute (CBOE 1m); Web "about once per minute" | — | Schwab chains captured ≤ 1 / minute per symbol while the desk runs (F14.13 schedule) | A | = | Same cadence; different data. |
| Replay / history: 9 months desktop, 1 month Web, "Replay mode (1m historical)" | — | As-of captures replay (PL-ASOF accepted); captures pruned after **30 days** | A | − | Retention is a setting (OPTIONS §9); raising it is a disk / config decision, not code. |
| Markets: SPX for CBOE studies; NDX / QQQ / SPY basic levels; Web adds VIX; no futures options, no single stocks | — | Any Schwab stock / ETF / index chain; $SPX / $NDX index chains behind a check; CME futures options (needs entitlement); Black-76 path | B / D | ≈ | TradeDesk is broader in instruments, narrower in data class. VIX chain: unverified on Schwab. |
| "To Futures Price" (index → futures basis, auto expiration) / desktop charts drawn on ES / NQ | — | QQQ→NQ, SPY→ES ratio projection (ETF strike × futures last ÷ ETF last); index chains behind a check | A / B | ≈ | Different conversion method (ratio vs basis); documented. |
| Web platform: symbol / timeframe menus, layouts, sync, detach, templates, workspace, hotkeys, drawing tools, technical-analysis tab | — | Desk workspace (F19), link groups, pop-outs, studies on the same chart | A | = | TradeDesk already is the browser host with gamma on the price chart. |
| Alerts on gamma studies | not documented | Option-pane study alerts and Pattern rules (PR #22) | B | TradeDesk ahead | |
| Pricing: Web Prime $49, Institutional $69; desktop Pro $125 | — | $0; no CBOE licence | — | — | |

## 5. Items where the vendor documentation cannot settle equivalence

The following vendor behaviours are undocumented (no formula, defaults or method) and therefore cannot be matched by any
amount of reading; TradeDesk's rows already carry its own definitions by Kevin's October 21 decision:
Deep V-Tracker, Deep Wall, Deep-M Effort, Deep-M IVB, Shift Candle "Trinity", Stop Spotter combination logic, Ratio
High / Low, Big Trades Analysis thresholds, Zero / Major / Minor gamma derivation, Expected Move IV source, GEX Profile
Hedging model, every CBOE market-maker study, Dynamic Walls, Exhaustion Detector, Market Maker Pressure / Sentiment,
"Half Bar" entry, Imbalance Filter in the Pattern Builder, Market Statistics AVG / Dev, Heatmap intensity scale, and all
vendor default values the articles leave blank. See each inventory's "Documentation sufficiency" line.
