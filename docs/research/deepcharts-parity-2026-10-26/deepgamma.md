# DeepGamma Desktop and DeepGamma Web — feature inventory
Researched 2026-10-26 via WebFetch of official pages.

Method note: WebFetch returns a model-condensed rendering of each page, not raw HTML. Short quoted phrases below are the tool's verbatim quotes; everything else is the tool's structured paraphrase of the article. Settings, allowed values and defaults were requested exhaustively and are reproduced as returned. Where the tool reported a page gap (missing text, blank menu item, missing default) that gap is recorded rather than filled. Every help-center page carried the same page metadata "Published: Oct 26, 2026, 2:04 PM UTC"; this looks like a site-wide render timestamp, not an article date. Desktop articles carry "Updated: Oct 21, 2026"; Web articles show no updated date.

## Features page (verbatim facts, numbers, prices, data sources)
Source: https://www.deepcharts.com/features/deepgamma (fetched twice, second pass for exact quotes).

- Product: DeepGamma is a gamma exposure (GEX) tool, "now native to DeepChart", available as "Deepcharts Desktop or Web Version". Tagline quoted: "Anticipate Options Market Makers Hedging flows and volatility regimes."
- Data source claims (quoted): "Meet the GEX calculated from tagged CBOE data (SPX only)"; "Real CBOE MM data for SPX"; "No assumption in the calculation."; "100% certain if its a market maker or not."; section heading "Gamma Exposure from Actual MM Data". The page does not mention OPRA or the word "participant" (the help articles use "participant data").
- Update frequency / resolution (quoted): heading "1 min resolution"; "1-minute resolution for SPX with real-time data". Comparison-table row: "CBOE 1m Data".
- Replay history (quoted, under heading "Seamlessly Replay Gamma"): "9 months for desktop," and "1 month and expanding for web".
- Markets: SPX for all CBOE/market-maker modules. "Basic Levels available" "for NDX, QQQ and SPY", described as "Total market gamma by volume or open interest and put/call walls". No mention of ES, NQ, futures options or single stocks anywhere in product copy (futures appear only in the risk disclaimer).
- Module groups as listed on the page:
  - Gamma Exposure (CBOE, SPX only): GEX Profile, Hedging Profile, Heatmap, GEX Summary, Gamma Levels.
  - "Beyond just Gamma" (options flow): Deep Option Trades, Expected Move, Net Flow, Option Delta.
  - Classics ("raw open interest and volume for the whole options market, without filters"): Put & Call Walls, Gamma & OI Profile, Gamma Bands, Options Volume.
- "Why DeepGamma" comparison table rows: "CBOE 1m Data"; "Natively on Orderflow Charts"; "Advanced Backtester Orderflow + Optionflow"; feature row "Big Flows, Options Delta, Gamma/GEX Profiles, Gamma Bands, Gamma Heatmaps". Columns "Most GEX Solutions" and "Most Orderflow Platforms". The yes/no marks are graphics and did not survive text extraction, so which competitor column is marked for which row is UNVERIFIABLE from this fetch.
- Prices on the features page: none. Banner: "-25% TO DEEPGAMMA WEB OFFERS" / "DEEPGAMMA WEB FLASH SALE" with a countdown reading all zeros. Buttons: "Get Desktop Access", "Get WEB Access", "Get Access", "Log In" (https://my.deepcharts.com/). Free e-book "100% FREE".
- Links to help-center articles: none (only the generic ../helpcenter).

Pricing pages (fetched for the prices the features page lacks):

- https://www.deepcharts.com/pricing/deepgamma-web
  - Plan "Prime": $49/month, "billed $588 yearly" (49 x 12 = 588, no annual discount). Term selector shows "1 Month, 3 Months, 6 Months, 1 Year". Checkout: https://my.deepcharts.com/checkout/product/154
  - Plan "Institutional": $69/month, "billed $828 yearly"; description "Everything in Prime plus Premium Models". Checkout: https://my.deepcharts.com/checkout/product/161
  - Feature lists as rendered (the page repeats the same list under both plans; the tool could not tell which plan excludes Premium Models):
    - Premium Models: Dynamic Walls, Market Maker Pressure, Exhaustion Detector
    - MM Suite (SPX only): GEX Profile, GEX Heatmap, GEX Hedging Profile, Big Flows, Total GEX Summary, Net Flow, Option Delta, Gamma Levels
    - Option Classics (SPX, NDX, QQQ, SPY): Gamma Envelopes, Gamma Profile - OI, Put & Call Walls, Options Volume, Expected Move
    - General: Convert to Futures Prices, Replay mode (1m historical), 24/7 support, Discord Server Access
  - Trial: "A demo trial in replay mode only" (../gamma-demo). The demo page (https://www.deepcharts.com/gamma-demo) says only "Try DeepGamma Web for FREE" / "Free Demo Access - replay mode only"; no dates, symbols, duration or history stated.
  - No data-source, update-frequency or history-length claims beyond "Replay mode (1m historical)".
- https://www.deepcharts.com/pricing/deepchart (desktop host of DeepGamma)
  - Entry plan (unnamed; "All essential Volume & Orderflow tools"): $45/month, "billed $540 yearly"; includes Orderflow, Footprint, Volume, Delta Profile, Big Trades, Gamma. Checkout product/4.
  - "Advanced" ("Proprietary indicators and Premium Live Sessions"): $69/month, "billed $828 yearly"; "Includes Deep Trader Program". Checkout product/106.
  - "Pro" ("Real Gamma, GEX levels and option flow data."): $125/month, "billed $1,500 yearly"; "Available for Windows, or on Mac via Parallels". Checkout product/141.
  - Premium Features list (repeated under every price block, so plan mapping is UNVERIFIABLE): DeepGamma Institutional, DeepGamma Prime, DeepGamma Chain, Deep NQ Effort (by Fabervaale), Deep Trades, Deep V-Tracker, Pattern Builder & Auto-Backtester, DeepDom (3 Months Trial, "FOR NEW USERS").
  - General Features: Big Trades ("Multi year historical data"), All Orderflow Indicators, Deep Replay, Advanced DOM, Demo Trading, Portfolio Risk Manager, Trade Copier (BETA), Deep Templates, 24/7 Support.
  - Data feeds: real-time via dxFeed, Rithmic, CQG "and others" (no price given); 15-minute delayed dxFeed feed "Included". No CBOE/options data fee is listed anywhere.
  - "DeepGamma Chain" appears here and nowhere in either help center: UNVERIFIABLE feature.
- https://www.deepcharts.com/ (the "Bundle" pricing link points at the home page itself): no bundle price or plan exists on the page. Claims: "Replay historical price action at any speed"; "+0.015s, Refresh Rate, Behind Candlesticks" (no context); same -25% DeepGamma Web flash-sale banner (countdown at zero).

## Help-center structure — Desktop (every article with URL)
Index: https://www.deepcharts.com/helpcenter/deepgamma ("DeepGamma - Help Center", "Knowledge Base of DeepGamma"). Article links are `./article/<slug>` relative to `/helpcenter/deepgamma`, which resolves to `/helpcenter/article/<slug>`; all 14 resolved. No sub-categories.

1. Option Big Flows — https://www.deepcharts.com/helpcenter/article/option-big-flows
2. Option Delta — https://www.deepcharts.com/helpcenter/article/option-delta
3. Option Envelopes — https://www.deepcharts.com/helpcenter/article/option-levels-envelopes
4. Option Envelopes Advanced — https://www.deepcharts.com/helpcenter/article/option-envelopes-advanced-deepchart
5. Option Expected Move — https://www.deepcharts.com/helpcenter/article/option-expected-move
6. Option Gex Heatmap — https://www.deepcharts.com/helpcenter/article/option-gex-heatmap
7. Option GEX Profile — https://www.deepcharts.com/helpcenter/article/option-gex-profile
8. Option GEX Profile Hedging — https://www.deepcharts.com/helpcenter/article/option-gex-profile-hedging-de
9. Option Levels — https://www.deepcharts.com/helpcenter/article/option-levels
10. Option Levels Advanced — https://www.deepcharts.com/helpcenter/article/option-levels-advanced
11. Option Profile — https://www.deepcharts.com/helpcenter/article/option-profile-deepchart
12. Option Summary — https://www.deepcharts.com/helpcenter/article/option-summary
13. Option Summary Gex — https://www.deepcharts.com/helpcenter/article/option-summary-gex
14. Option Volume — https://www.deepcharts.com/helpcenter/article/option-volume

Desktop article reading order (prev/next chain): Volume → Delta → Envelopes → Profile → Gex Heatmap → Big Flows → Expected Move → Levels → Summary → GEX Profile → GEX Profile Hedging → Levels Advanced → Summary Gex → Envelopes Advanced → Volume.

Common desktop setup: New → Option Chart → Select Instrument (NDX: NQ-CME/CME; QQQ: NQ-CME/CME; SPX: ES-CME/CME; SPY: ES-CME/CME) → Indicator Add → search → "+" → settings icon. Some articles also offer a Templates bar at the bottom of the Option Chart with preset tabs (C/P Σ, GAMMA-P, GEX-P, GEX-H) and a right-click → Settings on the tab. The "Option Chart" menu step renders with blank icon placeholders in several articles. Every desktop article has no updated date later than Oct 21, 2026 and no images except two in Option Profile.

## Help-center structure — Web (every category/article with URL)
Index: https://www.deepcharts.com/helpcenter/deepgamma-web ("DeepGamma Web Help Center" — "Find guides, options indicators, and platform documentation for DeepGamma Web." / "Knowledge base of DeepGamma WEB."). Switch links: DeepChart (../helpcenter), DeepDom (./deepdom).

Categories:
- Getting Started — https://www.deepcharts.com/helpcenter/deepgamma-web/getting-started ("Get to know DeepGamma Web, access the platform, and explore its interface.")
  - DeepGamma Web - Platform Overview — https://www.deepcharts.com/helpcenter/deepgamma-web/article/deepgamma-web-platform-overview (only article)
- Indicators — https://www.deepcharts.com/helpcenter/deepgamma-web/indicators ("Explore DeepGamma Web options indicators, settings, and market insights.") — 19 articles:
  1. Option Big Flows - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-big-flows-deepgamma-web
  2. Option Delta - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-delta-deepgamma-web
  3. Option Dynamic Walls - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-dynamic-walls
  4. Option Envelopes - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-envelopes
  5. Option Envelopes Advanced - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-envelopes-advanced-deepgamma-web
  6. Option Exhaustion Detector - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-exhaustion-detector
  7. Option Expected Move - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-expected-move-deepgamma-web
  8. Option Gex Heatmap - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-gex-heatmap-deepgamma-web
  9. Option Gex Profile - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-gex-profile-deepgamma-web
  10. Option Gex Profile Hedging - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-gex-profile-hedging-deepgamma-web
  11. Option Levels - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-levels-deepgamma-web
  12. Option Levels Advanced - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-levels-advanced-deepgamma-web
  13. Option Market Maker Pressure - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-market-maker-pressure-deepgamma-web
  14. Option Market Maker Sentiment — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-market-maker-sentiment
  15. Option Net Flow - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-net-flow
  16. Option Profile - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-profile-deepgamma-web
  17. Option Summary - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-summary-deepgamma-web
  18. Option Summary Gex - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-summary-gex-deepgamma-web
  19. Option Volume - DeepGamma Web — https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-volume-deepgamma-web
- Features — https://www.deepcharts.com/helpcenter/deepgamma-web/features — "Articles will be added soon." (empty)
- How To — https://www.deepcharts.com/helpcenter/deepgamma-web/how-to — "Articles will be added soon." (empty)
- Layouts & Templates — https://www.deepcharts.com/helpcenter/deepgamma-web/layouts-templates — "Articles will be added soon." (empty)

Common Web setup: open a chart → Indicators (Menu Bar) → green "Add indicator" → tab Options (standard; SPX/SPY/NDX/QQQ) or Options (Cboe) (SPX only) → search → gear icon → Apply. Many indicators also have a toggle in the Settings quick bar (green Settings button). Web settings windows are organised as Parameters / Series tabs with Color, Line style and Marker groups; Web adds a "Default" expiration choice that follows the global Expirations setting in the quick bar. Web articles have no images except Option Profile ("Stack Profile Example").

## Platform overview (Web) — full summary
Source: https://www.deepcharts.com/helpcenter/deepgamma-web/article/deepgamma-web-platform-overview (fetched twice). Category: Getting Started. No updated date.

- What it is: the browser version of DeepGamma, opened from the DeepCharts dashboard (left sidebar "Deepgamma Web"); a separate subscription; "needs no separate market data feed". Confirm "Server status: connected" (green dot) in the top bar.
- Top bar: Server status, Theme (dark/light), Platform settings (gear: General Settings, HotKey Settings), Help (Guides, Release notes, Calendar Events), Logout.
- Menu bar: Symbol (NDX, QQQ, SPX, SPY, VIX; default SPX); Timeframe (1, 5, 10, 15, 30, 45 minutes); Chart type (Candlesticks / Line [default] / OHLC Bars; Countdown timer on/off; Auction filter on/off; ETH tick shows extended hours, unticked = RTH only; Price settings); Indicators; Property (Price settings: back color, border color, text size, text color, last price color; Grid on/off, line color, line style default dotted); Template (save/load indicator setup); Sync (same symbol across charts in a layout); Workspace (saves charts, indicators, settings; restored next visit); Save; Layout (multi-chart); Fullscreen.
- Chart quick-bar buttons: Settings (green) opens the quick bar; Detach window opens the symbol in a separate window.
- General Settings: Text size (default Small); Move X and Y axes on chart drag (default on).
- HotKeys (re-recordable): Pointer Alt+P, Crosshair Alt+C, Hand Alt+H, Zoom range Alt+R, Line Shift+L, Horizontal line Shift+H, Parallel line Shift+P, Rectangle Shift+R, Text Shift+T.
- Adding charts: "+" beside the chart tab → choose symbol → new tab labelled e.g. "SPX 1m", "QQQ 1m".
- Annotations / right-click menu: Pointer, Crosshair, Hand; drawing tools (horizontal line, vertical line, horizontal ray, line, parallel lines, rectangle, ellipse, text, Fibo retracement, Fibo projection, counter); show/hide annotations; Snap annotations (Ctrl+S); Erase all drawings; Indicators (Ctrl+I); Price Settings / Property (Ctrl+P).
- Settings quick bar:
  - Session / replay: Latest (default, live); Past date loads that session and starts the replay tool (choose date → wait → set start point on timeline → Play; back to live with Latest). History length is NOT stated in the article (the features page says 1 month for web; pricing says "Replay mode (1m historical)").
  - To Futures Price: off by default; SPX chart shows SPX index price, not ES; when on, chart shifts by the index-futures difference; the conversion expiration is chosen automatically and cannot be changed; may differ from the platform for a day or two around rollover.
  - Expirations: default 0 DTE; one global setting, overridable per indicator.
  - Indicator quick toggles — Standard calculation (SPX, SPY, NDX, QQQ): Call / Put Profile ("call and put volume by strike, showing call and put walls"); Call / Put Levels; Gamma Profile ("volume multiplied by gamma by strike, assuming market makers are long calls and short puts"); Gamma Envelopes (Zero Gamma with Major and Minor). CBOE (SPX only): Dex Profile (M.M); Gex Profile (M.M); Gex Heatmap (M.M); Hedging Profile (M.M) (= Option Gex Profile Hedging); O.I. Profile (RT) ("open interest by strike, calculated in real time from live buy and sell flow"); O.I. Levels (RT) (= Option Levels Advanced with OI (R.T.) source); Dynamic Walls ("a dynamic range, with appearance as the only setting"); M.M. Sentiment (bottom strip: regime, direction, volatility); M.M. Pressure (overlay line "similar to cumulative volume delta, built from options data", optional moving averages); Exhaustion (markers, separate call/put colours).
  - CBOE indicators work only on SPX; toggles are disabled on NDX/SPY/QQQ; settings are kept when switching back to SPX.
- Indicators panel: three tabs — Options (standard; SPX, SPY, NDX, QQQ: Call/Put Profile, Call/Put Levels, Gamma Profile, Gamma Envelopes), Options (Cboe) (SPX only: Dex Profile (M.M), Gex Profile (M.M), Gex Heatmap (M.M), Hedging Profile (M.M), O.I. Profile (RT), O.I. Levels (RT), Dynamic Walls, M.M. Sentiment, M.M. Pressure, Exhaustion), Technical analysis (e.g. ATR, Bollinger bands). Adding an Options (Cboe) indicator on another symbol shows no values.
- Data refresh (key claim): "DeepGamma Web is not a tick-by-tick feed. Indicator data refreshes about once per minute", described as in line with other platforms using CBOE data.
- Not mentioned: OPRA, alerts, replay history length.
- Support: 24/7 live chat (Zoho SalesIQ widget) or support@deepcharts.com.
- Odd link: "Next article" points to `./:UNZtHPdcw` (unresolved slug; not followed).

## Studies
Shared vocabulary used by the articles (both platforms), recorded once:
- GEX: "an estimate of dealer gamma exposure at a strike, combining volume with the gamma greek" (no multiplier, no spot² term, no sign convention stated).
- "Gamma (Call - Put)" / "Gex (Call - Put)": "assumes market makers are long calls and short puts"; call gamma minus put gamma per strike.
- OI-R / OI (R.T.): "real-time open interest" "calculated from live CBOE buy and sell flow"; example "2 sells and 1 buy" → "net open position of 1". Official exchange OI is end of day.
- Gex (Market Maker): "real CBOE reported market maker gamma exposure", "also called the convexity ladder elsewhere"; Dex (Market Maker): CBOE-reported dealer delta exposure, "DEX ladder"; Gex (Call OI-R - Put OI-R): "state GEX"; Market Maker Net Flow: net delta flow from market-maker buying and selling.
- Include Carry or Open Interest: includes open interest carried from prior sessions; off = current session only.
- No article mentions OPRA, implied-volatility surfaces (except Expected Move and Hedging), alerts, or how buy/sell or open/close classification is derived.

### Option Big Flows — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-big-flows (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-big-flows-deepgamma-web (no updated date). Features page name: "Deep Option Trades" / "Big Flows". Pricing: MM Suite (SPX only).
- What it does: options counterpart of Big Trades. Plots a marker on the chart when a large-premium option trade executes, showing call/put, buy/sell and open/close. Premium = "contract price multiplied by volume".
- Settings (desktop; web differences in brackets):
  - `Expiration — 0 DTE, <=1d … <=7d, <=31d, <=91d, All expirations / 0 DTE — DTE filter` [web adds "Default" (follows quick bar), default Default]
  - `Min. Premium (USD) — USD amount / 1,000,000 — only flows at or above this premium plot`
  - `Action - Enabled — on/off / not stated (web: off) — enable buy/sell filter`
  - `Action - Filter — Buy|Sell / not stated (web: Buy) — side kept when enabled`
  - `Hide call/put strike overlap — on/off / enabled — hides call and put executed at same strike, same time (treated as offsetting)`
  - Call Plot: `Marker — Circle|Square|Diamond|Text / Diamond`; `Display mode generic — Fill|Hollow / Fill`; `Buy color / green [web: blue]`; `Sell color / red`; `Open display mode / Fill`; `Open buy / green [web: light blue]`; `Open sell / red`; `Close display mode / Hollow`; `Close buy / green [web: dark green]`; `Close sell / red`.
  - Put Plot: `Marker / Square`; same groups; desktop buy green / sell red [web: buy orange, sell green; open buy orange, open sell green; close buy dark yellow, close sell dark green].
  - Size: `Text size / 12`; `Text color / white`; `Marker min size / 60`; `Marker max size / 120`; `Marker max std dev / 1.0 — scales marker size vs premium standard deviation`.
  - Desktop tip: invert only the Put Plot colours so green = bullish, red = bearish.
- Display and interactions: markers on the price chart (diamond = call, square = put; filled = open, hollow = close). No lower pane, presets, right-click or alerts mentioned.
- Input data class: CLASSIFIED FLOW — desktop: "requires real CBOE participant data"; markers show "buy or sell, and open or close". Web: "Option Big Flows uses CBOE data and shows values on SPX charts only."
- Calculation class: STANDARD filter (premium = price x volume; size scaled by premium std-dev) on top of UNDOCUMENTED classification (how buy/sell and open/close are labelled is not described).
- Markets/underlyings: SPX only (desktop instrument ES-CME/CME).
- Availability status: CONFIRMED CURRENT (both help centers; pricing page lists Big Flows).
- Documentation sufficiency: PARTIAL — settings complete; classification method and data vendor contract not described.
- Media described: none (desktop); none, two empty note callouts (web).

### Option Delta — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-delta (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-delta-deepgamma-web. Pricing: MM Suite.
- What it does: net delta from options trading activity in a subgraph below price; call vs put dominance; estimate of market-maker hedging pressure on futures. "Option Delta is available on SPX only."
- Settings (desktop):
  - `Expiration — 0 DTE, <=1d…<=7d, <=31d, <=91d, All / All expirations`
  - `Value — Contracts|Premium|Future contracts / Contracts — unit of delta`
  - `Option type — Cumulative|Call|Put / Cumulative — "call delta minus put delta"`
  - `Revert — on/off / off — invert to estimated market-maker side`
  - `Cumulative — on/off / off — running session total ("CVD for options")`
  - Subgraph Delta (1): `Color / green`; `2° Color / purple`; `Subgraph Style / Bars`; `Auto Color — None|Slope|+/- / +/-`; `Line Style — Solid|Dash / Solid`; `Line Width / 5`; Short Name; Name/Value Label; Name/Value Background; Chart color for marker; `Include on Auto Center / enabled`.
- Settings (web, Parameters/Series):
  - `Expiration — Default, 0 DTE … All / Default`
  - `Value — Net contracts|Net premium|Net contracts x delta|Net contracts x gamma|Net contracts MM|Net premium MM|Net MM x delta|Net MM x gamma / Net contracts` — the "MM" variants use "CBOE market maker data"; "Net MM x delta" is described as a real-time CVD estimating hedging impact if each trade were immediately hedged.
  - `Option Type — Cumulative difference|Call|Put|Cumulative sum / Cumulative difference` (Cumulative sum intended for "x delta" values since call/put deltas carry opposite signs)
  - `Revert / Disabled`; `Cumulative / Disabled`
  - Series: `Color / green`; `2° Color / purple`; `Type / Bars`; `Line style — Solid|Dash / Solid`; `Line width / 5`; `Auto color / +/-`; Marker: Name label off, Name background off, Value label on, Value background on, Use chart color off, Show line off, Name.
- Display and interactions: lower pane bars. No presets/right-click/alerts.
- Input data class: CLASSIFIED FLOW — desktop: "Option Delta requires CBOE data" (instrument note); the customer-vs-market-maker split requires participant labels; web Value options "Net contracts MM … based on CBOE market maker data". Revert is an estimate assuming market makers take the other side.
- Calculation class: STANDARD arithmetic as stated (net contracts, premium, x delta, x gamma, call minus put, cumulative sum) on CLASSIFIED inputs; no further formula.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL — web Value list is richer than desktop (desktop lacks MM/x-delta/x-gamma variants); "Future contracts" conversion unexplained.
- Media described: none.

### Option Envelopes — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-levels-envelopes (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-envelopes. Features/pricing names: "Gamma Bands", "Gamma Envelopes" (Option Classics).
- What it does: three horizontal gamma levels on price — Zero Gamma (dealer gamma flips sign; above = dealers long gamma dampen, below = short gamma amplify), Major Gamma (highest dealer-gamma concentration above price), Minor Gamma (secondary concentration).
- Settings:
  - `Data source — Gamma (Call - Put)|Call Σ - Put Σ|Call/Put Σ|Call/Put OI (Eod)|Gamma (Call OI-E - Put OI-E) / Gamma (Call - Put)` — gamma volume = "options volume multiplied by the gamma greek at each strike"; OI-E = prior session end-of-day OI.
  - `Expiration — 0 DTE, <=1d, <=7d, <=31d, <=91d, All / All expirations` [web: adds Default; default Default]
  - `Include Carry or Open Interest — on/off / disabled` [web default: Enabled]
  - `Number of Strikes (0 - unlimited) / 0`
  - Subgraphs: Zero Gamma (1) `Color / yellow`, `Style — Line|Hidden / Line`; Major Gamma (2) `Color / green`, `Style — Line|Hidden|BrokerLine / BrokerLine` [web: "Broken line"]; Minor Gamma (3) `Color / purple`, `Style / BrokerLine`. Shared: `2° Color` [web default red], `Auto Color / None`, `Line Style / Solid`, `Line Width / 1`, Short Name, Name/Value Label [web: value label on, name label off], backgrounds, Chart color for marker, `Include on Auto Center / disabled` [web: Show line off instead].
- Display and interactions: overlay lines on price chart. No lower pane/presets/alerts; desktop article does not mention a Templates tab for it.
- Input data class: ORDINARY CHAIN — "Options volume multiplied by the gamma greek"; "Open interest from the previous session's end-of-day close"; CBOE/market-maker/participant data not mentioned.
- Calculation class: STANDARD inputs (volume x gamma, call-put OI x gamma) but the rule that turns the per-strike series into the Zero/Major/Minor levels is UNDOCUMENTED (no formula for the zero-crossing or the ranking).
- Markets/underlyings: NDX, QQQ, SPY, SPX.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL — level derivation missing.
- Media described: none.

### Option Envelopes Advanced — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-envelopes-advanced-deepchart (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-envelopes-advanced-deepgamma-web. Pricing name presumably "Gamma Levels" (MM Suite) — mapping not stated on the pricing page.
- What it does: same three levels as Option Envelopes but computed from real-time CBOE open interest (OI-R) "instead of using volume".
- Settings:
  - `Data source — Gamma (Call OI-R - Put OI-R)|OI (R.T.) / Gamma (Call OI-R - Put OI-R)` — "real time open interest multiplied by the gamma greek".
  - `Expiration — 0 DTE, <=1d, <=7d, <=31d, <=91d, All / 0 DTE`
  - `Include Carry or Open Interest / enabled`
  - `Number of Strikes / 0`
  - Subgraphs as Option Envelopes (Zero yellow Line; Major green BrokerLine/Broken line; Minor purple BrokerLine/Broken line; shared options identical).
- Display and interactions: overlay lines. Tip: divergence from the volume-based Option Envelopes "may be a signal on its own".
- Input data class: CLASSIFIED FLOW — "calculated from real-time open interest from CBOE market maker data"; "OI (R.T.): real-time open interest calculated from live CBOE buy and sell flow"; "Available on SPX only, because it requires CBOE participant data."
- Calculation class: STANDARD weighting (OI-R x gamma) on CLASSIFIED input; level derivation UNDOCUMENTED.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL.
- Media described: none.

### Option Expected Move — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-expected-move (Updated Oct 21, 2026; description: "Plots an implied-volatility-based session range to show expected targets, stretched moves, and possible volatility breakouts."); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-expected-move-deepgamma-web. Pricing: Option Classics.
- What it does: shaded band Range (1) with Range + (2) upper and Range - (3) lower boundaries; expected session move from options implied volatility. Article's probability statements: one SD "roughly 70%", two SD "roughly 95%".
- Settings:
  - `Interval — Daily|Thirty minute / Daily` [web: Daily|30 minutes]
  - `Value — Average|One standard deviation|Two standard deviation / One standard deviation` [web: Normal|1 standard deviation|2 standard deviations]
  - Range (1): Line, Background, 2° Line, 2° Background colours; `Subgraph Style — Hidden|Range / Range`; `Auto Color / None`; `Line Style / Solid`; `Line Width / 1`; labels; `Include on Auto Center / disabled`.
  - Range + (2): `Color / green`; `Style — Line|Hidden|BrokerLine / Hidden`; `Short Name / "0DTE R+"`. Range - (3): `Color / purple`; `Style / Hidden`; `Short Name / "0DTE R-"`. [web: same with 2° color red, Type Line|Hidden|Broken line, Marker group]
- Display and interactions: overlay band on price. No lower pane/presets/alerts.
- Input data class: ORDINARY CHAIN — "based on options implied volatility"; "derived from options pricing". No OI/volume/CBOE/market-maker mention.
- Calculation class: STANDARD in kind (IV-based SD range) but the formula (which IV — ATM, straddle, average; time scaling; 70% vs the usual 68%) is not given. The default Short Names "0DTE R+/R-" imply the 0 DTE chain is used; the article does not say.
- Markets/underlyings: NDX, QQQ, SPY, SPX.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL — formula and IV source missing.
- Media described: none.

### Option Gex Heatmap — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-gex-heatmap (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-gex-heatmap-deepgamma-web. Pricing: MM Suite "GEX Heatmap"; web quick-bar toggle "Gex Heatmap (M.M)"; desktop Templates tab "GEX-H".
- What it does: coloured horizontal blocks on price showing dealer GEX by level over time; teal/cyan positive (call side, dealers long gamma), orange/salmon negative (put side, short gamma); intensity = strength.
- Settings:
  - `Data source — Gex (Market Maker)|Gex (Call - Put)|Dex (Market Maker)|Gex (Call OI-R - Put OI-R)|Market Maker Net Flow|Call/Put Σ|Call Σ - Put Σ|Call/Put OI-R / Gex (Market Maker)`
  - `Option expiration type — 0 DTE, <=1d…<=7d, <=31d, <=91d, All / 0 DTE` [web: adds Default; default Default]
  - `Include Carry or Open Interest / off` [web: enabled]
  - `Number of Strikes / 0`
  - Intensity: `Mode — Proportional session|Proportional time average|Proportional combined / Proportional combined` (combined = 50/50 current session and prior-session same-time average; recommended); `Std. Dev / 1` [web: 0.5]; `% Cut off / 30` [web: 7]; `% Max. opacity / 90` [web: 75]
  - Colors: `Call / Positive / teal`; `Put / Negative / orange-salmon`
  - `Extend far right / off` [web: enabled]
- Display and interactions: overlay blocks. Desktop: Templates bar "GEX-H" tab, right-click tab → Settings. Web: quick-bar toggle + gear. No alerts.
- Input data class: CLASSIFIED FLOW — "Supported underlying: SPX only, because it requires real CBOE participant data"; "Gex (Market Maker): uses CBOE-reported market maker gamma exposure"; OI-R from "live CBOE buy and sell flow". (The Gex (Call - Put), Call/Put Σ, Call Σ - Put Σ sources are ordinary-chain computations but the indicator itself is gated to SPX/CBOE.)
- Calculation class: PROPRIETARY/UNDOCUMENTED for the MM sources (vendor-reported exposure, no formula); STANDARD for Gex (Call - Put) in kind; intensity scaling described in words only.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL.
- Media described: none.

### Option GEX Profile — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-gex-profile (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-gex-profile-deepgamma-web. Pricing: MM Suite "GEX Profile"; desktop Templates tab "GEX-P"; web quick-bar toggles "Gex Profile (M.M)" and "Dex Profile (M.M)" (same indicator, different data source).
- What it does: vertical profile panel (right side) of dealer gamma exposure by strike; "Gex" mode single net profile (green positive/purple negative), "Gex split" / "Gex (market maker C/P)" call right, put left.
- Settings (desktop):
  - `Data Source — Gex (Market Maker)|Gex (Market Maker C/P)|Market Maker Net Flow|Call/Put OI-R|Dex (Market Maker)|Gex (Call OI-R - Put OI-R) / Gex (Market Maker)`
  - Background/Text: `Background call / green`; `Background put / purple`; `Text Enabled / off`; `Text size / 11`; `Text call / white`; `Text put / white`; `Disputed Highlight / off`; `Disputed call color / green`; `Disputed put color / purple`
  - Width/Offset: `Width type — Automatic|Percentual period|Window width|Fixed bars / Automatic`; `Current Width / 10`; `Current Offset / 0`; `Previous Width / 15`; `Previous Offset / 0`
  - Visual: `Number of profiles / 5`; `Vbp opacity / 90`; `Border width / 1.00`; `Show above bars / off`; `Visual style — Solid|Hollow / Solid`; `Align to the right / off`; `Always visible / off`
  - Peak Positive: `Enable / off`; `Highlight / off (green)`; `Show Line / on (green)`; `Line Width / 1`; `Line Style — Solid|Dash|Dot|Dash dot|Dash dot dot / Dash`. Peak Negative: same, purple.
  - Rolling Values M1/M5/M15/M30: `Enable / off`; `Line width / 1`; `Style / Dot, Dot, Dash, Solid`; colour per line.
  - Summary: `Enable Summary / off`; `Text Color / white`; `Positive / green`; `Negative / red`; `Text size / 12.00`
  - (desktop article does not list Expiration / Include Carry / Number of Strikes for this indicator — gap in the article, not confirmed absent)
- Settings (web additions/differences): `Expiration — Default, 0 DTE, <=1d, <=7d, <=31d, <=91d, All / Default`; `Include Carry or Open interest / Enabled`; `Stack profile (if possible) / Disabled`; `Number of Strikes / 0`; Colors: disputed call dark green, disputed put light purple; Text colours light gray-blue; Sizing: `Strike Ticks Height (%) / 75`, `Number of rows / 1`, `Position / 1`, `Size / 1`; Peak negative line colour light purple; Rolling lines gray with `Flip only / off`; Rolling condition: `Min. % Difference / 20`, `Min. % of max value / 20`; Strike Grid (vertical only): `Enable / off`, `Line width / 1`, `Line style / Dot`, `Price centered / on`.
- Display and interactions: right-side profile with peak lines, rolling snapshot lines, summary totals; desktop Templates tab "GEX-P" with right-click → Settings. No alerts.
- Input data class: CLASSIFIED FLOW — "Option Gex Profile is available on SPX only, as it requires real CBOE participant data."; "real CBOE reported market maker gamma exposure".
- Calculation class: PROPRIETARY/UNDOCUMENTED (vendor-reported MM exposure; no formula). OI-R netting example only.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL.
- Media described: none.

### Option GEX Profile Hedging — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-gex-profile-hedging-de (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-gex-profile-hedging-deepgamma-web. Pricing: "GEX Hedging Profile"; web toggle "Hedging Profile (M.M)"; desktop Templates tab "GEX-H" is the heatmap, the hedging profile has no tab named in the article; referred to elsewhere as "H - GEX".
- What it does: vertical profile estimating, per strike, whether market-maker hedging would amplify (purple), attenuate (green) or be neutral (olive/yellow) to a move reaching that strike, "using implied volatility and option Greeks, not gamma exposure alone".
- Settings: `Color amplifying / purple`; `Color attenuating / green`; `Color neutral / olive-yellow`; Width/Offset (`Width type / Automatic`; `Current Width / 10`; `Current Offset / 0`; `Previous Width / 15`; `Previous Offset / 0`); Visual (`Number of profile / 5`; `Vbp opacity / 90`; `Border width / 1.00`; `Show above bars / off`; `Visual style / Solid`; `Align to the right / off`; `Always visible / off`; `Strike Ticks Height (%) / 75`). No data-source or expiration setting is listed in either article.
- Display and interactions: profile panel. No alerts/presets.
- Input data class: CLASSIFIED FLOW by gating ("available on SPX only, as it requires CBOE data") although the stated inputs are implied volatility and Greeks; whether MM positions enter the model is not stated.
- Calculation class: PROPRIETARY/UNDOCUMENTED — "evaluates implied volatility and Greeks to estimate whether MM hedging would push price further … or work against it"; no formula.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: INSUFFICIENT for reimplementation — model undisclosed; only colours/layout documented.
- Media described: none.

### Option Levels — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-levels (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-levels-deepgamma-web. Pricing/features name: "Put & Call Walls"; web quick-bar "Call / Put Levels".
- What it does: horizontal lines at top-ranked strikes by volume, GEX or OI; strength shown by triangle count (green down-triangles positive, red [web: purple] up-triangles negative); labels show source + expiration; plus a static yellow Zero Gamma line independent of Number of levels.
- Settings:
  - `Data source — Gamma (Call - Put)|Call/Put Σ|OI (Eod)|Gamma (Call OI-E - Put OI-E) / Gamma (Call - Put)` — last is "the difference between call and put end of day open interest, multiplied by the gamma greek"
  - `Expiration — 0 DTE, <=1d, <=7d, <=31d, <=91d, All / All expirations` [web: Default]
  - `Include Carry or Open Interest / disabled` [web: enabled]
  - `Number of Strikes / 0`
  - Extension: `Number of sessions / 1`; `Number of levels / 2`; `Extension mode — None|Till interaction|Till end window / Till interaction`
  - Label: `Text size / 11`; `Custom header / none`; `Align previous values on right / enabled`; `Align current values on right / disabled` [web adds `Text color / light gray-blue`]
  - Lines: `Positive color / green`; `Negative color / red` [web: purple]; `Zero color / yellow`; `Lines width / 1`; `Lines style — Solid|Dash|Dot|Dash dot|Dash dot dot / Dash` [web: Solid]
- Display and interactions: overlay level lines with triangle markers; "Till interaction" extension. No alerts.
- Input data class: ORDINARY CHAIN — volume, end-of-day OI, gamma; "calculated using the standard assumption that market makers are long calls and short puts"; no CBOE mention.
- Calculation class: STANDARD inputs; ranking rule and Zero Gamma location UNDOCUMENTED.
- Markets/underlyings: NDX, QQQ, SPY, SPX.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL.
- Media described: none (blank icon placeholders in the setup step).

### Option Levels Advanced — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-levels-advanced (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-levels-advanced-deepgamma-web. Web quick-bar "O.I. Levels (RT)" (adds it with OI (R.T.) source; Indicators-panel add defaults to Gex (market maker)).
- What it does: Option Levels using CBOE market-maker data; same triangle ranking and static Zero Gamma line (here "calculated using CBOE market maker data"). Claimed "more reliable than the standard Option Levels indicator, particularly around 0DTE and OPEX".
- Settings: `Data source — Gex (Market Maker)|Market Maker Net Flow|OI (R.T.)|Dex (Market Maker)|Gamma (Call OI-R - Put OI-R) / Gex (Market Maker)`; `Expiration / All expirations` [web Default]; `Include Carry or Open Interest / disabled` [web enabled]; `Number of Strikes / 0`; Extension/Label/Lines identical to Option Levels (desktop negative red, style Dash; web negative purple, style Solid, text colour light gray-blue).
- Display and interactions: overlay lines; recommended with Option Summary, GEX Profile, GEX Heatmap, GEX Profile Hedging.
- Input data class: CLASSIFIED FLOW — "uses real CBOE market maker data"; "Option Levels Advanced is available on SPX only, as it requires CBOE data."
- Calculation class: PROPRIETARY/UNDOCUMENTED (vendor MM exposure) with STANDARD OI-R x gamma option; ranking undocumented.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL.
- Media described: none.

### Option Profile — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-profile-deepchart (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-profile-deepgamma-web. Features/pricing names: "Gamma & OI Profile", "Gamma Profile - OI"; desktop Templates tabs "C/P Σ" and "GAMMA-P"; web quick-bar "Gamma Profile" (Gamma (call - put)) and "Call / Put Profile" (Call / put ∑).
- What it does: strike profile of call (green, left) and put (purple, right) volume or gamma volume, like a volume profile; call wall / put wall; peak lines; rolling snapshots; summary totals.
- Settings (desktop): `Data source — Gex (Call - Put)|Call/Put Σ|Call Σ - Put Σ|Call/Put OI (Eod) / not stated (first listed Gex (Call - Put))`; `Expiration — 0 DTE, <=1d, <=7d, <=31d, <=91d, All / All expirations`; `Include Carry or Open Interest / off`; `Stack profile (if possible) / off`; Background/Text (green/purple, `Text Enabled / off`, `Text size / 11`, white text); Disputed (`Highlight / off`, green/purple); Plot (`Width type / Automatic`; `Current Width / 10`; `Current Offset / 0`; `Previous Width / 15`; `Previous Offset / 0`; `Number of profile / 5`; `Vbp opacity / 90`; `Border width / 1.00`; `Show above bars / off`; `Visual style / Solid`; `Align to the right / off`; `Always visible / off`; `Strike Ticks Height (%) / 75`); Peak positive/negative (`Enable / on`; `Highlight / off`; `Show Line / on`; `Line Width / 1`; `Line Style / Dash`); Rolling M1/M5/M15/M30 (`Enable / off`; `Line Width / 1`; styles Dot/Dot/Dash/Solid); Summary (Net, Call, Put totals).
- Settings (web additions): `Data Source` adds `Gamma (call OI-E - put OI-E)` and default is Gamma (call - put); `Expiration / Default`; `Include Carry / On`; `Number of Strikes / 0`; disputed dark green / light purple; text light gray-blue; Sizing (Strike Ticks Height 75, rows 1, position 1, size 1); Peak Enable default Off (desktop On); peak negative line light purple; Rolling lines gray with `Flip only / off`; Rolling condition (`Min. % Difference / 20`, `Min. % of max value / 20`); Summary (`Enable / off`, white, green, red, `Text size / 12`); Strike grid (vertical only) (`Enable / off`, `Line width / 1`, `Line style / Dot`, `Price centered / on`).
- Display and interactions: right-side profile; desktop Templates tabs with right-click → Settings; web quick-bar toggles. No alerts.
- Input data class: ORDINARY CHAIN — "contract volume, gamma, end-of-day open interest"; "assumes market makers are long calls and short puts"; CBOE not mentioned.
- Calculation class: STANDARD (volume x gamma per strike, call minus put; raw volume; EOD OI; OI x gamma), formulas in words only.
- Markets/underlyings: NDX, QQQ, SPY, SPX.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: SUFFICIENT for the data sources (the only study with concrete per-strike definitions), PARTIAL for disputed/flip logic.
- Media described: desktop images "Stack Profile Example" and "Gamma Profile View - With Rolling Values"; web image "Stack Profile Example".

### Option Summary — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-summary (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-summary-deepgamma-web.
- What it does: session net GEX as a lower-pane oscillator (green positive regime, purple negative); optional Marker paints regime bands on the price chart (desktop) / indicator-panel background (web).
- Settings: `Data source — Gex (Call - Put) only`; `Expiration — 0 DTE, <=1d, <=7d, <=31d, <=91d, All / All expirations` [web Default]; `Include Carry or Open Interest / disabled`; Marker: `Enable / disabled`; `Positive color / green` [web dark green]; `Negative color / purple`; `Value / 0`; `Opacity / 20`; Regime (1): `Color / green`; `2° Color / purple`; `Subgraph Style — Line|Bars|Ignore / Bars`; `Auto Color / +/-`; `Line Style / Solid`; `Line Width / 4`; Name Label off; Value Label on; Name Background off; Value Background on; Chart color for marker off; `Include on Auto Center / enabled` [web: Show line off].
- Display and interactions: lower pane + optional background bands. No alerts.
- Input data class: ORDINARY CHAIN — "combining volume with the gamma greek"; "assuming market makers are long calls and short puts"; CBOE not mentioned.
- Calculation class: STANDARD (sum over strikes of call GEX minus put GEX; the tool's shorthand, article gives it in words).
- Markets/underlyings: NDX, QQQ, SPY, SPX.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: SUFFICIENT in kind (simple net), PARTIAL on exact GEX units.
- Media described: none.

### Option Summary Gex — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-summary-gex (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-summary-gex-deepgamma-web. Pricing: "Total GEX Summary" (MM Suite).
- What it does: Option Summary using CBOE-reported market-maker data; "can be more reliable than Option Summary during 0DTE and OPEX sessions".
- Settings: `Data source — Gex (Market Maker)|Gex (OI R.T.)|Dex (Market Maker)|Market Maker Δ / Gex (Market Maker)`; `Expiration / All expirations` [web Default]; `Include Carry / disabled`; Marker and Regime (1) settings identical to Option Summary.
- Display and interactions: lower pane oscillator + marker bands; web article references an example chart "above" that was not present in the extracted text.
- Input data class: CLASSIFIED FLOW — "uses CBOE-reported market maker data rather than the standard assumption"; "SPX only, because it requires CBOE data."
- Calculation class: PROPRIETARY/UNDOCUMENTED (vendor MM exposure netted across strikes).
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL.
- Media described: none found (web text refers to an example chart that did not extract).

### Option Volume — both
- Source / Dates: Desktop https://www.deepcharts.com/helpcenter/article/option-volume (Updated Oct 21, 2026); Web https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-volume-deepgamma-web. Pricing: "Options Volume" (Option Classics).
- What it does: call (green) and put (purple) option volume as bars in a lower pane; contracts, premium or futures-equivalent.
- Settings: `Expiration — 0 DTE, <=1d…<=7d, <=31d, <=91d, All / All expirations` [web: Default, 0 DTE, <=1d, <=7d, <=31d, <=91d, All / Default]; `Value — Contracts|Premium|Future contracts / Contracts`; `Display mode — Splitted|Stacked / Splitted` (desktop only; web is stacked bars by default and lists no display-mode setting); Subgraphs Total Volume (1) (`Style — Line|Hidden / Hidden`; `Line Width / 1`; `Include on Auto Center / enabled`), Call Volume (2) (`Color / green`; `Style / StackedBars`; `Line Width / 5`), Put Volume (3) (`Color / purple`; same); shared Auto Color None, Line Style Solid, labels.
- Display and interactions: lower pane. Desktop heading "Option Volume Indicator View" has no content beneath it. No alerts.
- Input data class: ORDINARY CHAIN — "options volume (contracts and premium traded), contract price, and expiration"; premium "calculated as contract price multiplied by volume". No CBOE mention.
- Calculation class: STANDARD; "Future contracts" conversion unexplained.
- Markets/underlyings: NDX, QQQ, SPY, SPX.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: SUFFICIENT (except futures-equivalent conversion).
- Media described: none.

### Option Dynamic Walls — Web
- Source / Dates: https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-dynamic-walls (no updated date). Pricing: "Premium Models" (Institutional plan). Quick-bar toggle "Dynamic Walls".
- What it does: "proprietary DeepChart indicator that plots a band on your chart"; price above/below/inside the band read as trend direction; "Overlap" secondary band appears when a higher filter is applied. Platform overview: "a dynamic range, with appearance as the only setting".
- Settings (Walls and Overlap tabs, identical except noted): `Line / light blue`; `2° Line / red`; `Background / blue`; `2° Background / red`; `Type — Hidden|Range / Range`; `Line style — Solid|Dash|Dot|Dash dot|Dash dot dot / Solid`; `Line width / 1 (Walls), 0 (Overlap)`; `Auto color — None|Slope|+/- / None`; Marker: Name label, Value label, Use chart color, Name background, Value background, Show line all disabled; `Name / empty`. No parameter controls the model.
- Display and interactions: shaded band overlay on price. No alerts.
- Input data class: UNSTATED beyond "uses CBOE data and shows values on SPX charts only" — the article names no OI, volume, IV, Greek or participant input.
- Calculation class: PROPRIETARY/UNDOCUMENTED (article says "proprietary"; no model description).
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT (Web); not in desktop help center; the desktop pricing page lists "Proprietary indicators" for the Advanced plan without naming this one, so desktop availability UNVERIFIABLE.
- Documentation sufficiency: INSUFFICIENT — appearance only.
- Media described: none.

### Option Exhaustion Detector — Web
- Source / Dates: https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-exhaustion-detector. Pricing: Premium Models. Quick-bar toggle "Exhaustion".
- What it does: square markers where price may be losing momentum; labels "LONG PUT - exhaustion" / "SHORT CALL - exhaustion"; "not a guarantee".
- Settings: `Pressure — Low|Medium|High|Strong / High` (fewer markers at stronger settings); Price filter: `Enabled / enabled`; `Period (bars) / 5`; `Call above (% of range) / 70`; `Put below (% of range) / 30`; Plot: `Display mode — Markers|Background / Markers`; `Call buy / cyan`; `Call sell / magenta`; `Put buy / red`; `Put sell / green`; `Text color / light gray-blue`; `Text size / 10`; `Marker size (%) / 100`; `Background opacity / 30`; `Hollow / disabled`.
- Display and interactions: markers on price or background colouring. Suggested companions: H - GEX profile, MM Pressure, O.I. Levels (RT), footprint, Option Big Flows. No alerts.
- Input data class: CLASSIFIED FLOW implied — marker colours are "Call buy / Call sell / Put buy / Put sell" (side-labelled), gated "uses CBOE data and shows values on SPX charts only"; no explicit input list.
- Calculation class: PROPRIETARY/UNDOCUMENTED — "no formula or model description"; the article does not even use the word proprietary.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT (Web); desktop UNVERIFIABLE.
- Documentation sufficiency: INSUFFICIENT.
- Media described: none (one empty blockquote).

### Option Market Maker Pressure — Web
- Source / Dates: https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-market-maker-pressure-deepgamma-web. Pricing: Premium Models. Quick-bar toggle "M.M. Pressure".
- What it does: pressure from market-maker activity over time, "similar to a cumulative volume delta but built from options data"; line green positive / light purple negative; optional moving averages.
- Settings: `Overlay on chart / disabled` (separate panel "MM Pressure" by default); Average 1: `Enabled / enabled`; `Type — Simple|Exponential|Weighted|Double exponential|Triple exponential|Hull|Smoothed|Least squares / Exponential`; `Length / 15`; Average 2: `Enabled / disabled`; `Type / Exponential`; `Length / 30`; Series MM Pressure: `Color / green`; `2° Color / light purple`; `Line type — Line|Hidden / Line`; `Line style / Solid`; `Line width / 1`; `Auto color / +/-`; Marker (Value label on, Value background on, rest off); `Name / "MMP"`. Averages: `Color / orange`; `2° Color / red`; `Line style / Dash`; `Auto color / None`; markers off. (Text says Average 1 is yellow dashed; series default says orange — article inconsistency.)
- Display and interactions: lower pane by default, overlay optional. No alerts.
- Input data class: CLASSIFIED FLOW implied — "market maker activity", "uses CBOE data"; no explicit input list.
- Calculation class: PROPRIETARY/UNDOCUMENTED — no formula; the platform overview and pricing group it under "Premium Models". Note: Option Delta's web "Net MM x delta" is described in nearly the same words (real-time CVD of market-maker hedging); whether MM Pressure is that series or a different model is not stated.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT (Web); desktop UNVERIFIABLE.
- Documentation sufficiency: INSUFFICIENT.
- Media described: none.

### Option Market Maker Sentiment — Web
- Source / Dates: https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-market-maker-sentiment. Not named on the pricing page (closest: Premium Models / MM Suite). Quick-bar toggle "M.M. Sentiment".
- What it does: three strips at the bottom of the chart (order: Volatility, Direction, Regime): Regime (positive/negative gamma, "similar to Option Summary"); Direction (Up, Up strong, Down, Down strong); Volatility strip (shown only when a larger-than-usual daily range may be expected; may appear for part of a session). Regime is always calculated but only marked "when DeepChart considers it relevant", so the display can be blank.
- Settings: Regime `Mode — Disabled|Strip|Background / Strip`; `Positive color / teal`; `Negative color / salmon`; Direction `Mode — Disabled|Strip|Background / Strip`; `Up / green`; `Up strong / dark green`; `Down / purple`; `Down strong / dark purple`; `Color price bars / disabled`; Volatility strip `Enabled / enabled`; `Color / light gray-blue`; Plot: `Strip height (px) / 12`; `Extend to far right / enabled`; `Background opacity / 10`.
- Display and interactions: bottom strips, background tint, or price-bar colouring. No alerts.
- Input data class: UNSTATED — "calculates it from options data" and "uses CBOE data and shows values on SPX charts only"; nothing more.
- Calculation class: PROPRIETARY/UNDOCUMENTED.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT (Web); desktop UNVERIFIABLE.
- Documentation sufficiency: INSUFFICIENT.
- Media described: none.

### Option Net Flow — Web
- Source / Dates: https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-net-flow. Features page "Net Flow"; pricing MM Suite "Net Flow". No quick-bar toggle named.
- What it does: three lines in a lower panel "Net Flow": Call (green), Put (light purple), Difference (bars); running session totals that "behave like a cumulative volume delta".
- Settings: `Expiration — Default|All expirations|0 DTE|<=1d|<=7d|<=31d|<=91d / Default`; `Value — Contracts|Premium|Delta / Premium`; `Difference on secondary axis / Disabled`; `Revert / Disabled` (customer side → estimated market-maker side, "similar to the Revert setting on Option Delta"); Series Call/Put: `Color / green, light purple`; `2° Color / red`; `Type — Line|Hidden|Broken line / Line`; `Line style / Solid`; `Line width / 3`; `Auto color / None`; Marker (value label on, value background on); `Name / Call, Put`. Difference: `Color / green`; `2° Color / light purple`; `Type — Line|Bars|Hidden|Broken line / Bars`; `Line width / 1`; `Auto color / +/-`; `Name / Diff`.
- Display and interactions: lower pane. No alerts.
- Input data class: CLASSIFIED FLOW — "uses CBOE data and shows values on SPX charts only"; "customer side" vs "estimated market maker side"; signed net flow per side requires buy/sell labelling (not described).
- Calculation class: STANDARD accumulation (running net by contracts, premium or delta; difference = call minus put) on CLASSIFIED inputs.
- Markets/underlyings: SPX only.
- Availability status: CONFIRMED CURRENT (Web). The features page lists "Net Flow" for the product generally; the desktop help center has no Net Flow article, so desktop availability UNVERIFIABLE (the desktop GEX Profile/Heatmap/Levels Advanced "Market Maker Net Flow" data source is a per-strike profile, not this time series).
- Documentation sufficiency: PARTIAL.
- Media described: none.

## Desktop vs Web differences (table)

| Topic | DeepGamma Desktop (inside DeepChart) | DeepGamma Web (deepcharts.com) |
|---|---|---|
| Host / entry | Windows DeepChart desktop ("or on Mac via Parallels"); New → Option Chart → Select Instrument (ES-CME/NQ-CME) → Indicator Add; Templates bar presets (C/P Σ, GAMMA-P, GEX-P, GEX-H) with right-click → Settings | Browser app from my.deepcharts.com dashboard; Indicators panel with tabs Options / Options (Cboe) / Technical analysis; Settings quick bar toggles; Parameters/Series settings tabs |
| Data feed | DeepChart needs a market-data subscription (dxFeed, Rithmic, CQG, "and others"; free 15-min delayed dxFeed); options/CBOE data fee not listed | "needs no separate market data feed" |
| Update cadence | Features page: "1-minute resolution for SPX with real-time data"; comparison row "CBOE 1m Data" | "not a tick-by-tick feed. Indicator data refreshes about once per minute" |
| Replay history | "9 months for desktop" (features page) | "1 month and expanding for web" (features page); pricing "Replay mode (1m historical)"; overview does not state length |
| Symbols | NDX, QQQ, SPY, SPX via futures instruments; CBOE studies SPX only | NDX, QQQ, SPX (default), SPY, VIX; timeframes 1/5/10/15/30/45 min; CBOE studies SPX only, toggles disabled elsewhere |
| Studies documented | 14 (all also on Web) | 19 = the same 14 + Dynamic Walls, Exhaustion Detector, Market Maker Pressure, Market Maker Sentiment, Net Flow |
| Expiration filter | Explicit per indicator (desktop defaults mostly All expirations; Big Flows, Heatmap, Envelopes Advanced default 0 DTE) | Adds "Default" that follows the global Expirations quick-bar setting (global default 0 DTE) |
| Include Carry or OI default | Mostly disabled (enabled only in Envelopes Advanced) | Mostly enabled (Summary/Summary Gex disabled) |
| Option Delta Value options | Contracts / Premium / Future contracts | 8 options incl. MM and x-delta/x-gamma variants |
| Option Volume | Splitted/Stacked display mode | Stacked bars only (no display-mode setting listed) |
| Heatmap defaults | Std.Dev 1, cut-off 30%, max opacity 90, extend-right off, carry off | Std.Dev 0.5, cut-off 7%, max opacity 75, extend-right on, carry on |
| Profile extras | Rolling snapshots, peaks, summary | Adds Flip-only rolling condition, Sizing rows, Strike grid, Number of Strikes, Stack profile for GEX Profile |
| Negative level colour | Red (Levels, Levels Advanced) | Purple |
| Futures conversion | Charts are drawn on the futures instrument (ES/NQ) | Index price by default; "To Futures Price" toggle shifts by index-futures basis, auto-chosen expiration |
| Workspace features | Deep Templates, Deep Replay, backtester (features page "Advanced Backtester Orderflow + Optionflow") | Template, Workspace, Layout, Sync, Detach window, hotkeys, drawing tools; Features/How-To/Layouts help categories empty |
| Pricing | DeepChart plans $45 / $69 / $125 per month (yearly $540 / $828 / $1,500); which plan includes DeepGamma Prime/Institutional/Chain is not readable from the page | Prime $49/month ($588/yr), Institutional $69/month ($828/yr, "plus Premium Models"); free replay-only demo; -25% flash-sale banner with expired countdown |
| Alerts | Not mentioned in any article | Not mentioned in any article |

## Coverage
- Pages fetched successfully: 43 of 43 unique URLs (two were fetched twice with different prompts: the features page and the Web platform overview). Breakdown: features page 1; help-center indexes 4 (deepgamma, deepgamma-web, deepgamma-web/indicators, deepgamma-web/getting-started); platform overview 1; desktop articles 14; Web articles 19; pricing/deepgamma-web 1; pricing/deepchart 1; gamma-demo 1; home page 1. No fetch failures. Limitation: WebFetch returns a model-condensed rendering, so "verbatim" is limited to the short quotes it preserved; images, comparison-table check marks and one example chart did not survive extraction.
- Not explored: links seen but not followed — ../features/deepchart, ../features/deepdom, ../pricing/deepdom, ../datafeeds, ../changelog, ../blog, ../e-book, ../affiliate, ../integrations, ../careers, legal pages, the DeepDom help center (./deepdom), the empty Web categories (features, how-to, layouts-templates — index says "Articles will be added soon"), the platform-overview "Next article" link `./:UNZtHPdcw`, the Zoho live-chat widget, my.deepcharts.com checkout/product/4, /106, /141, /154, /161 (checkout pages; not opened), and the "DeepGamma Chain" item named only on the DeepChart pricing page.
