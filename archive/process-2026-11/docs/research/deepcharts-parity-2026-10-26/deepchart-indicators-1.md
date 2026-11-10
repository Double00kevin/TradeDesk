# DeepChart Pro — Indicators (articles 1–38)
Researched 2026-10-26 via WebFetch of official pages.

Note on dates: every article in this slice shows "Published Oct 26, 2026, 2:04 PM UTC" in page metadata (a build/crawl timestamp) and "Updated Oct 22, 2026" in the article header. The published stamp postdates the updated stamp on every page, so treat the published value as a site-generation timestamp rather than an authoring date. No article in this slice carries a NEW or beta label; DeepDOM and DeepGamma appear only in site navigation/footer, never in article bodies.

## Absolute Levels indicator
- Source: https://www.deepcharts.com/helpcenter/article/absolute-levels-indicator
- Product: DeepChart Pro (desktop); no DeepDOM/DeepGamma mention
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Draws two user-defined horizontal price lines on the chart, intended as support/resistance reference levels. Settings are opened via the indicator settings icon.
- Settings:
  - First Value — numeric price / default not stated — first absolute level
  - Second Value — numeric price / default not stated — second absolute level
  - First Line Color, First Line Style, First Line Thickness — not stated — appearance of line 1
  - Second Line Color, Second Line Style, Second Line Thickness — not stated — appearance of line 2
- Display and interactions: price-chart overlay (horizontal lines); colour/style/thickness per line; no click/right-click behaviour or alerts described
- Calculation / data requirements: none (static user values); data requirements not stated
- Availability status: CONFIRMED CURRENT — article live, describes present settings dialog
- Documentation sufficiency: PARTIAL — no defaults, no allowed line styles, no label behaviour
- Media: none described

## Annotations Overlay
- Source: https://www.deepcharts.com/helpcenter/article/annotations-overlay
- Product: DeepChart Pro (desktop); no DeepDOM/DeepGamma mention
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: "Overlay Annotations" imports the annotations drawn by an indicator on another chart (e.g., Deep Swing, Bar POC) into the current chart. Example given: Bar POC from a 30-minute chart overlaid on a 5-minute chart. Setup: add the indicator (indicators icon, upper-left), enter Chart ID and Indicator ID, click Apply and Save.
- Settings:
  - Chart ID — integer id / no default — source chart; found via right-click chart > Finder Window > enable Mirror; ID shown in first row of the viewfinder window when positioned on the source chart
  - Indicator ID — integer id / no default — source indicator; shown as the small number in parentheses next to the indicator in the source chart's indicator list
- Display and interactions: overlays on the target chart's price pane; right-click chart > Finder Window used to discover Chart ID; Apply and Save button lower-right; no alerts
- Calculation / data requirements: not stated (mirrors source indicator output)
- Availability status: CONFIRMED CURRENT — article live with step-by-step workflow
- Documentation sufficiency: PARTIAL — workflow is clear, but which indicators are eligible and refresh behaviour are not stated
- Media: figures referenced in text; no URLs given

## Aroon Oscillator
- Source: https://www.deepcharts.com/helpcenter/article/aroon-oscillator
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Plots Aroon Up minus Aroon Down as an oscillator around a zero line to show trend strength/direction, emerging trends, reversals and overbought/oversold conditions.
- Settings:
  - Length — integer / default 14 — bars in Aroon calculation; lower = more sensitive
  - Middle Level — default 0 — neutral line
  - Lower Level — default 80 (as printed; appears inverted with High Level)
  - High Level — default -80 (as printed; appears inverted)
  - Middle / Lower / Higher Level Color — colour — level line colours
  - Level Width — numeric — level line thickness
  - Subgraph "Aroon Oscillator": Color, 2° Color, Subgraph Style (default Bars), Auto Color (+/-), Line Style (Solid etc.), Line Width, Short Name
- Display and interactions: lower pane (bars by default); display toggles Name Label, Value Label, Chart color for marker, Name Background, Value Background, Include on Auto Center; no click/right-click or alerts described
- Calculation / data requirements: difference of Aroon Up and Aroon Down; formula not given; data requirements not stated (OHLC implied)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — defaults given but level defaults look inverted; no formula; no allowed ranges
- Media: none

## Aroon Up/Down
- Source: https://www.deepcharts.com/helpcenter/article/aroon-up-down
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Two lines (Aroon Up = bullish strength, Aroon Down = bearish strength), 0–100 range, showing how recently price made a new high/low within the selected period.
- Settings:
  - Length — integer / default 14 — bars in calculation
  - Middle Level — default 50; Lower Level — default 25; High Level — default 75
  - Middle / Lower / Higher Level Color; Level Width
  - Subgraphs Aroon Up and Aroon Down (identical options): Color, Subgraph Style (Line), Line Style (Solid default), Line Width, Short Name
- Display and interactions: lower pane; Name Label, Value Label, Name Background, Value Background, Include on Auto Center; no click/right-click or alerts described
- Calculation / data requirements: standard Aroon (not formally stated); data requirements not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — defaults present; no formula or ranges
- Media: none

## Auction Gap Tracker
- Source: https://www.deepcharts.com/helpcenter/article/auction-gap-tracker
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Flags "unfinished auction" gaps — consecutive price levels where one side (aggressive buyers or sellers) printed zero or near-zero volume while the other side was active. The example shows four consecutive levels with no aggressive sellers, drawn as a green rectangle. Rectangles fade in opacity once price crosses (triggers) them.
- Settings:
  - Minimum Tick Vol — numeric / no default — minimum volume the tick containing the zero must have
  - Threshold-max. unfinished — integer / no default — 0 = only zero prints; 1 = ticks with one contract on Ask or Bid also count; higher extends further
  - Include Mode — Intrabar | All — Intrabar excludes bar highs/lows; All tracks everything meeting the parameters
  - Min. Num. Of Consecutive Zero — integer / example 5 — consecutive zero levels needed to highlight
  - Num. Extended Bars — integer — how far lines extend
  - Line Width — numeric
  - Buy Color / Sell Color — colour
  - Enable Triggered Zone — toggle — also plot gaps already retested
  - Trigger Only Touch — toggle — plot only gaps retested at least once
  - Buy/Sell Trig Color — colour — zones price has crossed
- Display and interactions: rectangle overlay on price pane; opacity drops when triggered; sound alerts can be enabled; no click/right-click described
- Calculation / data requirements: no formula; uses per-level bid/ask aggressor volume (footprint-style data implied, not stated)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — logic described, defaults absent, exact zero/threshold test not formalised
- Media: one image (green rectangle example) referenced, no URL

## Average Daily Range Target (ADR Target)
- Source: https://www.deepcharts.com/helpcenter/article/average-daily-range-target-(adr-target)
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Averages the high-to-low range over N previous periods and shows a label used to project intraday targets, take-profit/stop levels and exhaustion zones. One descriptive sentence is truncated ("based on current.").
- Settings:
  - Length Type — Daily | Weekly | Monthly / default not stated — bar type for range (Weekly/Monthly behaviour not explained)
  - Length — integer / example 10 — number of previous periods averaged
  - Font Size — numeric — label text size
  - Text Align — Left | Right — label alignment
  - Background — colour — label background
  - Text Color — colour
- Display and interactions: text label (location on chart not described); no click/right-click or alerts
- Calculation / data requirements: average of high-low range over Length periods of Length Type; data requirements not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults, no statement whether target lines are drawn vs label only, truncated text
- Media: none

## Average Directional Index (ADX)
- Source: https://www.deepcharts.com/helpcenter/article/average-directional-index
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Trend-strength indicator with ADX line plus Plus DI and Minus DI lines; helps distinguish trending from sideways markets.
- Settings:
  - Period — integer / "typically 14" — calculation period
  - Line Color — ADX line colour; Line Style — solid | dashed; Line Width — numeric
  - Plus DI Color; Minus DI Color — colours
- Display and interactions: lower pane (own chart area, confirmed by the layout article); settings icon opens config; no right-click or alerts
- Calculation / data requirements: not described; OHLC implied
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no formula, no smoothing type, no ranges
- Media: none

## Average True Range (ATR)
- Source: https://www.deepcharts.com/helpcenter/article/average-true-range
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Wilder volatility indicator showing degree of price change over a period. Notable DeepChart twist: a Display Mode that expresses ATR in ticks or periods.
- Settings:
  - Display Mode — Tick | Periods / default not stated — unit of display
  - Periods — integer / not stated — lookback
  - Indicator Model — "configure the indicator model settings" (no detail)
  - Subgraph: Color, Secondary Color (optional), Subgraph Style (Line | Broker line), Line Style (Solid, Dashed, Dotted, "etc."), Line Width
- Display and interactions: lower pane; settings icon; no right-click or alerts
- Calculation / data requirements: not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: INSUFFICIENT — "Indicator Model" undefined, "Broker line" style undefined, no defaults, no formula
- Media: none

## Awesome Oscillator
- Source: https://www.deepcharts.com/helpcenter/article/awesome-oscillator
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Momentum histogram from the difference of a short and a long moving average, fluctuating around zero; optional signal average line.
- Settings:
  - Average Type — moving-average type / default Simple — options not listed
  - AO Length 1 — integer / default 5 — short average
  - AO Length 2 — integer / default 34 — long average
  - Average Length — integer / no default — smoothing of optional signal line
  - Middle Level — default 50; Lower Level — default 20; High Level — default 80 (inconsistent with a zero-centred oscillator; article does not explain); level colours/width customisable
  - Subgraph "Awesome Oscillator": Color, 2° Color, Subgraph Style (Bars default), Auto Color (Slope), Line Style, Line Width, Short Name
  - Subgraph "Average": line with custom colour/style/width
- Display and interactions: lower pane; Name Label, Value Label, Name/Value Background, Include on Auto Center; no click/right-click or alerts
- Calculation / data requirements: short MA minus long MA; price input (median price?) not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — key defaults given; level defaults suspicious; input price and formula absent
- Media: none

## Bar POC indicator
- Source: https://www.deepcharts.com/helpcenter/article/bar-poc-indicator
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Order-flow tool that highlights each bar's Point of Control (highest-volume price in the bar) as a rectangle, optionally filtered (manual minimum volume or automatic standard-deviation filter), and extends POC lines to the right until price touches/closes through them, with an optional elapsed-time label.
- Settings:
  - Days to Load — integer / not stated — history loaded
  - Input Data — see "Different Types of Input Data" (Volume | Order | Aggregate)
  - Min/Max Filter — contract-size filter on included orders
  - Filter Mode — None | Manual | Auto — Auto uses internal algorithm to keep most relevant POCs
  - Auto Std. Dev. — numeric — std-dev threshold for Auto
  - Manual Min. Vol. — numeric — minimum POC volume in Manual mode
  - RTH settings — separate values for Regular Trading Hours (no detail)
  - Highlight: Show Rectangle (toggle), Line Width, Show Background (toggle), Back Opacity, Bid/Ask Color (rectangle colour by aggressor side)
  - Extended POC: Enable (toggle), Line Width, Max Bar Extension (0 = to right edge), Reset Start Day (only current day's POCs extended), Remove Line On Shadow Triggered (on = stop at first touch; off = stop on close beyond), Tick Margin Breakout (ticks beyond line a close must reach)
  - Duration on Extension: Enable, Text Size, Text Color — shows days/hours/minutes since extension started
- Display and interactions: price-pane overlay (rectangles + extended lines + timer text); no click/right-click or alerts described
- Calculation / data requirements: per-bar volume-at-price with bid/ask split (footprint data implied); Auto filter algorithm unspecified
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — behaviour well enumerated, defaults and Auto algorithm absent
- Media: none

## Big Trades
- Source: https://www.deepcharts.com/helpcenter/article/big-trades
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Plots large aggressive market orders as sized circles (optionally with text) in real time, with optional horizontal zones extended from them. Thresholds can be manual (min/max contracts) or automatic via the "Big Trades Analysis" tool (Options > Tools > Big Trades Analysis), which computes symbol-specific thresholds from price behaviour and volatility; results persist and are meant to be re-run weekly/monthly.
- Settings:
  - Days to Load — integer / not stated
  - Input Type — Volume | Order | Aggregate (per input-data article)
  - Filter Mode — Manual | Automatic
  - Manual Filter Min & Max — contracts / example Min 30
  - Intensity Level (Automatic mode) — Low | Medium | Strong
  - Markers (circles) toggle; Hollow Fill; Show Text
  - Standard Deviation — size scaling (keep default recommended); Minimum Size; Maximum Size
  - Minimum Opacity; Maximum Opacity; Ask Color (aggressive buyers); Bid Color (aggressive sellers)
  - Text: Plot Only Inside Bar; Text Size; Text Color
  - Zones: Biggest Only; Shadow Mode and Body Mode each All | Reverse Only | Trend Only | None; Bid Color; Ask Color; Opacity; Number of Bars (extension)
- Display and interactions: price-pane overlay markers and zones; no click/right-click or alerts described
- Calculation / data requirements: trade-size detection; Order input requires MBO feed (per input-data article); analysis algorithm unspecified
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — rich option list, no defaults, analysis algorithm opaque
- Media: none

## Bollinger Bands
- Source: https://www.deepcharts.com/helpcenter/article/bollinger-bands
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: SMA middle line with upper/lower bands at a standard-deviation multiple; volatility and overbought/oversold reference.
- Settings:
  - Input Data — High | Low | Open | Close / default not stated
  - Periods — integer / not stated
  - Std Dev Value — numeric / not stated — band multiplier
  - Series Bollinger Avg / Bollinger Up / Bollinger Down — each colour, style (solid | dashed), thickness
- Display and interactions: price-pane overlay; settings icon; no alerts
- Calculation / data requirements: SMA ± k·σ (described, not formalised); OHLC
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults (20/2 not stated), no formula
- Media: none

## Candlestick Bar
- Source: https://www.deepcharts.com/helpcenter/article/candlestick-bar
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Overlays a second candlestick series on the main chart built from a different bar type (Minutes, Volume bars, or Range), with its own colours, widths, opacity and optional vertical line at each close.
- Settings:
  - Parameter Type — Minutes | Vol Bars | Range / default not stated
  - Parameter 1 — size for Minutes/Range; target for Vol Bars
  - Parameter 2 — Reverse value for Vol Bars
  - Positive Bar / Negative Bar — colours; Show Filled Bar — toggle
  - Candle Width; Border Width; Opacity; Show Vertical Line on Close — toggle
- Display and interactions: overlay on main price chart; settings icon; no alerts
- Calculation / data requirements: bar construction rules not detailed; data requirements not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — "Reverse" semantics for Vol Bars not explained; no defaults
- Media: none

## Chaikin Accumulation/Distribution
- Source: https://www.deepcharts.com/helpcenter/article/chaikin-accumulation-distribution
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Cumulative A/D line combining close location within the candle and volume; optional smoothing average.
- Settings:
  - Enable (Average) — toggle; Average Type — Simple | Exponential | Triangular | Weighted; Avg Length — integer
  - Subgraph AD: Color, 2° Color, Subgraph Style (Line | Hidden), Auto Color (None | Slope | +/-), Line Style (Solid default), Line Width, Short Name
  - Subgraph AVG: colour/style/width
- Display and interactions: lower pane; Name Label, Value Label, Name/Value Background, Include on Auto Center; no alerts
- Calculation / data requirements: cumulative; formula not given; needs volume
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults or formula
- Media: none

## Commodity Channel Index (CCI)
- Source: https://www.deepcharts.com/helpcenter/article/commodity-channel-index
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Lambert's CCI measuring deviation from statistical mean; overbought/oversold levels; optional average line.
- Settings:
  - Input Data — price source (options not listed); Periods — integer
  - Averaging: Enable; Average Type (Simple, Exponential, "etc."); Periods
  - Levels: Level Value — overbought/oversold threshold; Zero Color
  - Series: CCI Color, Secondary Color, Auto Color (described as average-line colour), Subgraph Style, Line Style, Line Width, Use Secondary Axis
- Display and interactions: lower pane; Use Secondary Axis toggle; no alerts
- Calculation / data requirements: not given
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults, no constant (0.015) or formula
- Media: none

## Confluence Identifier
- Source: https://www.deepcharts.com/helpcenter/article/confluence-identifier
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Finds support/resistance zones where multiple elements — up to three Volume-by-Price profiles (POC, Value Area, Peaks, Valleys, Delta Imbalances), Zig Zag swing highs/lows, and Fibonacci-style retracements (38.2/50/61.8/75%) of the main swing — align within a tick tolerance. Zones are drawn on the chart, green for resistance and red for support, colour-graded by confluence count; a grey vertical line marks the calculation start.
- Settings:
  - Input Data — Volume | Orders; Filter Min; Filter Max (0 disables)
  - Tick Sensitivity — ticks; Minimum Number of Confluences — integer
  - Starting Mode — Zig Zag | Date; Start Date; Absolute % of Reversal for Zig Zag Trend; Number of Swings
  - % Absolute Variation for Zig Zag Inversion; Enable Zig Zag Swing; Include Swings in the First Half
  - VBP First/Second/Third: Enable; Profile Settings (Type Daily | Weekly | Monthly | Composite, tick grouping, min volume for Peaks, max volume for Valleys); Enablements (POC, Value Area, Peaks, Valleys, Delta Imbalances); Visual Appearance; Include by Number; Number of Profiles
  - Enable Retracements; Exclude Previous Retracements
  - Developing: show Zig Zag lines; bullish/bearish swing colours
  - Support & Resistance Colors — graded by confluence count
- Display and interactions: price-pane overlay zones and optional Zig Zag lines; no click/right-click or alerts
- Calculation / data requirements: counts aligned elements within Tick Sensitivity from start point; example 9 swings/3% start, 1% confluence swings, 3 within 5 ticks; needs volume-at-price (Orders mode implies MBO)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — thorough description, no defaults, no VBP peak/valley algorithm
- Media: text-only example, no URLs

## Delta % Highlight
- Source: https://www.deepcharts.com/helpcenter/article/delta-highlight
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Marks candles whose Delta Percentage (buy vs sell pressure balance) falls within a min/max band, in bid or ask colour.
- Settings:
  - Min Value — % / not stated — minimum |delta %| to mark
  - Max Value — % / 0 disables — upper bound
  - Bid Color — negative delta %; Ask Color — positive delta %; Opacity
- Display and interactions: markers on price candles; settings icon; no alerts
- Calculation / data requirements: delta % per candle (formula not given); bid/ask volume split needed
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults, delta % formula absent, marker shape/position absent
- Media: none

## Delta Bar
- Source: https://www.deepcharts.com/helpcenter/article/delta-bar
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Plots each candle's delta (buy-market minus sell-market) as candlestick/OHLC/body bars in a footer pane.
- Settings:
  - Data Setting — Volume | Order | Trades | Aggregate Volume | Aggregate Trades (Aggregate = small orders close in time traced to one parent order)
  - Filter Min; Filter Max (0 = none)
  - Colors (positive/negative); Subgraph Style — Candlestick | OHLC | CandleBody; Line Width
- Display and interactions: footer (lower) pane; settings icon; no alerts
- Calculation / data requirements: delta per candle; Order mode implies MBO
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults, OHLC-of-delta construction not explained
- Media: none

## Delta Cumulative Candlestick
- Source: https://www.deepcharts.com/helpcenter/article/delta-cumulative-candlestick
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Cumulative delta drawn as candlesticks in the footer, with optional session reset, moving average with deviation bands, and zero line; used to spot price/delta divergence.
- Settings:
  - Input Data — Volumes | Order | Aggregates Trades
  - Filter Min; Filter Max (0 = none)
  - Reset to Start Session — toggle
  - Average — toggle/length (moving average)
  - Zero Line — toggle
  - Subgraph Cumulative Delta: Colors, Subgraph Style (Candlestick | OHLC | CandleBody), Line Width
  - Subgraph Average: Color, Line Style, Line Width, Deviations (std-dev bands)
- Display and interactions: footer pane; settings icon; no alerts
- Calculation / data requirements: running sum of per-candle delta; article words it as sell-minus-buy in one place
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults, sign convention ambiguous, average type not stated
- Media: none

## Delta Cumulative Histogram
- Source: https://www.deepcharts.com/helpcenter/article/delta-cumulative-histogram
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Cumulative delta as bars or a line at the foot of the chart; green positive (buyer aggression), red negative.
- Settings:
  - Input data — Volumes | Trades
  - Filter Min; Filter Max (0 disables)
  - Restore at Start Session — toggle
  - Style — Bars | Line; Line style — Solid | Hatch; Line width; Colors; show/hide name and value; custom name
- Display and interactions: lower pane; settings icon; no alerts
- Calculation / data requirements: accumulated delta; article's sign wording conflicts (defines delta as sell minus buy yet positive = buyer aggression)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — defaults absent, sign ambiguity, broken "read about input data" link
- Media: none

## Depth of Market (DOM)
- Source: https://www.deepcharts.com/helpcenter/article/depth-of-market
- Product: DeepChart Pro (desktop) "Advanced DOM" (New > Book > ADV DOM); no explicit DeepDOM product mention in body
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Trading ladder with order execution, depth analysis and volume profiling. Default columns: P&L, B (buy order mgmt), Bid, Price, Ask, S (sell order mgmt), VP (daily volume profile). Top panel shows instrument, broker, account, position, daily P&L; fundamentals table shows % change, change from open, volume, trade count (stocks), suspension prices. Bottom bar: quantity, trading buttons, OCO toggle with saved OCO strategies (gear icon).
- Settings:
  - Order type (A menu) — Automatic | Limit | Market | Conditional
  - Number of Levels Show — integer / example 20 / unrestricted shows full feed depth
  - Columns (right-click header): B.PS / A.PS pull-stack (green added, red removed; A.PS inverted), BT (sold at market), AT (bought at market), Offers (order count per level)
  - Profiles: Volume | Delta | Bid/Ask; Resettable (eraser clears) or Daily
  - Customisation (gear, top-left): enable/disable sections, reorder columns, text/colour/background, price markers High/Low/Open/Suspension; Model section saves/loads layouts
- Display and interactions: Automatic mode — right-click Bid = Buy Market, right-click Ask = Sell Market, left-click Bid below price = Buy Limit, above = Buy Stop, left-click Ask above = Sell Limit, below = Sell Stop; pending orders: drag to move, right-click to delete, double-click to change quantity; right-click Price column = auto-recognition scale mode; click near top/bottom expands/compresses scale; no alerts described
- Calculation / data requirements: requires connected data feed; depth shown is whatever provider supplies; MBO/Level 2 not named (Offers column implies order-count data)
- Availability status: CONFIRMED CURRENT — detailed live-feature article (execution-related; out of TradeDesk scope per standing rules)
- Documentation sufficiency: PARTIAL — layout and click map are clear; P&L calc, defaults, profile settings absent
- Media: none in text; support contacts listed (ticket / support@deepcharts.com)

## Different Types of Input Data for Indicators
- Source: https://www.deepcharts.com/helpcenter/article/different-types-of-input
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Reference article defining the Input Data field under indicators' Data Settings. Volume = raw exchange prints (a 30-lot sweeping three 10-lots appears as three trades). Order = reconstructs aggressor orders; requires an MBO feed; the Advanced Time & Sales "List" column shows the two largest passive orders consumed (example 54 = 48 + 4). Aggregate = DeepCharts groups trades sharing the same aggressor ID (and tap speed) into a parent order (e.g., 100×5 = 500); works with any feed.
- Settings:
  - Input Data — Volume | Order | Aggregate / default not stated
- Display and interactions: Data Settings section of indicator dialogs; List column in Advanced Time & Sales
- Calculation / data requirements: Order needs MBO; Aggregate any feed; Volume raw trades
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — concept clear; aggregation algorithm (aggressor ID derivation, time window) unspecified
- Media: Advanced Time & Sales image referenced, no URL

## Divergence Detector
- Source: https://www.deepcharts.com/helpcenter/article/divergence-detector
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Labels volume divergences (VD), delta divergences (DV) or both (VDD) when price makes a new Zig Zag high/low without a matching volume / cumulative-delta move; sound alert available.
- Settings:
  - Calculation Mode (1) — Volume | Delta | Volume and delta
  - Calculation Mode (2) — Tick | Sec. to close | Close — when divergence is evaluated
  - Maximum Seconds To Close — integer
  - Zig Zag Mode — Absolute Reversal | Tick Reversal | Highest lowest
  - Absolute reversal — numeric; Tick Reversal / Highest Lowest — numeric
  - Plot: label text size; tick distance from high/low
  - Subgraphs: label background and text colours
  - Alert Sound — toggle
- Display and interactions: text labels on price pane; sound alert; no click/right-click
- Calculation / data requirements: Zig Zag swings + volume/cumulative delta comparison; bid/ask data needed for delta
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; "matching increase" threshold undefined
- Media: none

## Donchian Channel
- Source: https://www.deepcharts.com/helpcenter/article/donchian-channel
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Highest high and lowest low over Length bars as upper/lower lines (article mislabels them "+DI"/"-DI" in one place).
- Settings:
  - Length — integer / not stated
  - Subgraph Donchian_Channel: Color, 2° Color, Subgraph Style, Auto Color, Line Style, Line Width, Short Name
- Display and interactions: price-pane overlay; Name Label, Value Label, Name/Value Background, Include on Auto Center, Chart color for marker; no alerts
- Calculation / data requirements: max high / min low; OHLC
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no default length; no middle line mentioned
- Media: none

## Dynamic POC
- Source: https://www.deepcharts.com/helpcenter/article/dynamic-poc
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Rolling Point of Control over the last N minutes or bars, with three percentage envelope bands around it.
- Settings:
  - Period Mode — Minutes | Bars; Period Value — integer / example 120
  - % First — default 0.10; % Second — 0.25; % Third — 0.50 (article's example 5890/5910 around 5900 implies 0.10 means 0.10 %, not 10 %)
  - POC Color; Secondary Color; Subgraph Style; Line Width; Line Style; Short Name
- Display and interactions: price-pane overlay lines; settings icon; no alerts
- Calculation / data requirements: highest-volume price in window; volume-at-price needed
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — units of % ambiguous; no Period default
- Media: none

## FVG Identifier
- Source: https://www.deepcharts.com/helpcenter/article/fvg-identifier
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Detects Fair Value Gaps (three-candle imbalances) between min/max tick size, draws zones that extend forward until mitigated by a configurable % fill, with daily reset option.
- Settings:
  - Min num ticks; Max num ticks — integers
  - Line Width; Color; Back Opacity
  - Reset Start Day — toggle; Remove Line On Shadow Triggered — toggle (wick vs body close); Max bars extension (0 = indefinite); % breakout — fill % for mitigation
  - Chart area: Horizontal | Vertical; Panel selector
- Display and interactions: price-pane zones; no click/right-click or alerts
- Calculation / data requirements: OHLC only; formula not given
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; bullish/bearish colour split not stated
- Media: none

## Gap Detector
- Source: https://www.deepcharts.com/helpcenter/article/gap-detector
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Highlights price gaps (between bars) exceeding a percentage or tick threshold; optionally removes the highlight only once fully closed.
- Settings:
  - Calculation Mode — Percentual | Tick; Perc Value — %; Tick Value — ticks
  - Trigger Whole Bar — toggle
  - Opacity; bullish/bearish gap colours
- Display and interactions: price-pane overlay; settings icon; no alerts
- Calculation / data requirements: not stated; OHLC
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: INSUFFICIENT — thin article, no defaults, no gap definition (close-to-open vs high/low)
- Media: none

## How to Change the Layout of Indicators
- Source: https://www.deepcharts.com/helpcenter/article/how-to-change-the-layout-of-indicators
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Explains chart areas — area 1 is price, each additional indicator gets its own numbered area (ADX + MACD = three areas). Indicators button opens a dropdown listing each indicator and its area; set an indicator's chart-area number in its settings; give two indicators the same number to merge them into one pane.
- Settings:
  - Chart area — integer (1 = price chart) per indicator
- Display and interactions: Indicators button dropdown; indicator settings; no right-click or alerts
- Calculation / data requirements: n/a
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: SUFFICIENT for the layout mechanism it describes
- Media: images referenced, no URLs

## Ichimoku Indicator
- Source: https://www.deepcharts.com/helpcenter/article/ichimoku-indicator
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Tenkan-sen, Kijun-sen, Chikou Span and Senkou Span cloud (Kumo).
- Settings:
  - Conversion Line Period — default 9; Baseline Period — default 26; Lagging Span Period — default 26
  - Colours for Tenkan-sen, Kijun-sen, Chikou Span, Senkou Span; Subgraph style; Line style; Line width; Use Secondary Axis
- Display and interactions: price-pane overlay; settings icon; no alerts
- Calculation / data requirements: midpoint of high/low averages as described; Senkou B period (52) not listed
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — Senkou Span B period and cloud fill options absent
- Media: none

## Imbalance Rejector
- Source: https://www.deepcharts.com/helpcenter/article/imbalance-rejector
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Marks swing highs/lows where diagonal bid/ask imbalances at the extreme of bearish-candle highs or bullish-candle lows suggest rejection/reversal.
- Settings:
  - % Min. Imbalance — %
  - Minimum Diagonal Comparison — integer ≥1 — 1 compares last Ask tick vs second-to-last Bid tick (bearish) / last Bid vs second-to-last Ask (bullish); higher adds further diagonals
  - Lookback Period — bars to the left for swing qualification
  - Tick Offset — marker distance from high/low
  - Bullish/bearish colours; Marker shape — square | circle | diamond | triangle | cross; marker thickness
- Display and interactions: markers on price pane; no alerts described
- Calculation / data requirements: diagonal footprint comparisons — bid/ask volume at price needed
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — logic described, no defaults
- Media: none

## Imbalance Tracker
- Source: https://www.deepcharts.com/helpcenter/article/imbalance-tracker
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Detects stacked bid/ask imbalances and draws buy/sell zones extended forward; zones switch from Fresh to Triggered on touch or break; sound/popup alerts.
- Settings:
  - Minimum Imbalance % ; Minimum Volume Diff; Include zero on imbalance — toggle; Min. Num. Of Consecutive Imb — integer
  - Num. Extended Bars; Line Width
  - Fresh Zone: Buy Color; Sell Color
  - Triggered Zone: Enable Triggered Zone; Trigger Only Touch (touch vs break); Buy Trig Color; Sell Trig Color
  - Alerts: Enable; Alert-Name (sound); Popup-message (text)
- Display and interactions: price-pane zones; settings icon; sound + popup alerts
- Calculation / data requirements: imbalance method (diagonal vs horizontal) not stated; bid/ask-at-price needed
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; imbalance geometry not defined
- Media: none

## Important Levels
- Source: https://www.deepcharts.com/helpcenter/article/important-levels
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Plots prior daily/weekly/monthly High, Low, Open, Close, Average Value, POC, Value Area and VWAP as labels and/or lines, with session filter (None/ETH/RTH/Custom).
- Settings:
  - Days; Weeks; Months — counts of prior periods; Skip Last — toggle (exclude current period)
  - Font Size; Plot Type — Label | Line | Label and Line; Text Align — Left | Right | Current to Right | Current to Last
  - Enabled Levels per period: Average Value, Low, High, Open, Close, POC, Value Area, VWAP
  - Colours: Low, High, Open, Close, Mid Point, POC, Value Area, VWAP
  - Filter Time — None | ETH | RTH | Custom; Ini Session; End Session (exchange time zone)
- Display and interactions: price-pane overlay; no alerts
- Calculation / data requirements: POC/Value Area/VWAP from volume-at-price; VA % not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; VA percentage absent; Mid Point toggle inconsistency
- Media: none

## Inverse Cyber Cycle
- Source: https://www.deepcharts.com/helpcenter/article/inverse-cyber-cycle
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Ehlers-style cycle oscillator with two lines (Cycle A fast, Cycle B slow) around zero; crossovers and level breaches signal turning points.
- Settings:
  - Smoothing Alpha — numeric; Cycle A Length; Cycle B Length — integers
  - Middle Level (typically 0); Low Level; High Level; Level Colors; Level Width
  - Chart area: Horizontal | Vertical; Panel selector; Use sec. axis
  - Subgraphs A and B: colour, line style, width, auto colour, labels; Name/Value Label, Name/Value Background, Include on Auto Center, Chart color for marker
- Display and interactions: lower pane; no alerts
- Calculation / data requirements: not given
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: INSUFFICIENT — no defaults, no formula (non-standard indicator)
- Media: none

## Keltner Channel
- Source: https://www.deepcharts.com/helpcenter/article/keltner-channel
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: EMA centre line with bands at ATR × multiplier.
- Settings:
  - ATR Multiplier Value — default 2.00; Input — Close | Open | High | Low | Volume; Length — default 21
  - Keltner Avg Color; Secondary Color; Keltner Up Color; Keltner Down Color; Subgraph Style; Line Style; Line Width; Use Secondary Axis
- Display and interactions: price-pane overlay; no alerts
- Calculation / data requirements: EMA ± k·ATR; ATR period not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — ATR length absent
- Media: none

## Know Sure Thing
- Source: https://www.deepcharts.com/helpcenter/article/know-sure-thing
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Pring's KST — sum of four smoothed ROC components with a signal line; zero-line and crossover interpretation.
- Settings:
  - Use percent — toggle (raw vs % ROC)
  - Average Type (options not listed); Avg Length 1–4; Signal Period
  - ROC Length 1–4
  - Middle Level; Middle Level Color; Level Width
  - Chart area: Horizontal | Vertical; Panel selector; Use sec. axis
  - Subgraphs KST and Signal: colour, style, width, auto colour, labels; Name/Value Label and Background, Include on Auto Center, Chart color for marker
- Display and interactions: lower pane; no alerts
- Calculation / data requirements: weighting of components not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults (10/15/20/30 etc.), no weights
- Media: none

## Linear Regression
- Source: https://www.deepcharts.com/helpcenter/article/linear-regression
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Least-squares regression line over Length periods as a trend/dynamic S&R line.
- Settings:
  - Input Data — Close | Open | High | Low | Volume; Length — default 21
  - Regression Line Color; Secondary Color; Subgraph Style; Line Style; Line Width; Use Secondary Axis
- Display and interactions: price-pane overlay; no alerts
- Calculation / data requirements: linear regression (end-point vs full-segment not stated)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — plotted form (moving LR value vs segment) unspecified
- Media: none

## MACD Indicator
- Source: https://www.deepcharts.com/helpcenter/article/macd-indicator
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: MACD line, signal line and histogram.
- Settings:
  - Fast — default 12; Slow — default 26; Input Data — Close | Open | High | Low | Volume; Smooth — signal smoothing (default not stated)
  - MACD Histogram Color; MACD Signal Color; MACD Line Color; Secondary Color; Subgraph Style; Line Style; Line Width; Use Secondary Axis
- Display and interactions: lower pane; no alerts
- Calculation / data requirements: EMA based; signal default (9) not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — signal default missing
- Media: none

## Market Profile® (TPO - Time Price Opportunity)
- Source: https://www.deepcharts.com/helpcenter/article/market-profile
- Product: DeepChart Pro (desktop)
- Dates: published Oct 26, 2026 2:04 PM UTC (metadata) / updated Oct 22, 2026
- What it does: Full TPO implementation — 30-minute letter periods (A–Z, up to 26 per day; A+B = Initial Balance), Blocks or Profile rendering, Composite/Multiples/Custom period modes, tick grouping, POC (static, developing, shifted-POC zones), Value Area with developing VAH/VAL, Peaks/Valleys, summary statistics (volume, trades, delta, ticks, bid/ask), session filter/split (None/Filter/Splitted/Triple), and right-click Merge/Split of profiles.
- Settings:
  - TPO Base Minute — default 30; TPO Type — Blocks | Profile; Period TPO — Composite | Multiples | Custom; Length Type — Minutes | Days | Weeks | Months; Length Value; Split TPO — None | Last | Every
  - Start Date/Time; End Date
  - Auto Grouping — Automatic | Manual; Auto Group Factor; Manual Ticks
  - Color Mode — None | Fixed | Fading | Multi Colors; Fixed Vol/Bid/Ask/Line colours; Range Definition — Automatic | User-defined (Period A, B, C, others); Show Text; letter/open-close colours; text size
  - Width Type — Automatic | % Period | Window Width | Fixed Bars; Current/Previous Width and Offset
  - Number of Periods; TPO Opacity; Border Width; Show Above Bars; Visual Style — Solid | Hollow | Line | Line variant | Combined; Align-to-Right; Mirror; Always-Visible
  - POC: Enable; Highlight; Highlight Color; Show Line — None | Show | Developing | Extend Shifted; Extend Line — None | Till Interaction | Till End Window; Line Color/Width; Dev POC Start Time; Shifted POC Tick Group; Opacity POC Grouping
  - Value Area: Enable; % Value Area; Highlight; OutSide Color; Show Line; Developing; Extend Line; Line Color/Width
  - Peaks/Valleys: Sensitivity; Exclude High/Low; per Peak and Valley: Enable, Highlight, Minimum Volume, Highlight Color, Show Line, Extend Line, Line Width, Line Color
  - Summary: Enable; Volume Summary; Trade Summary; Text Color; Ask Color; Color Bid
  - Filter Mode — None | Filter | Splitted | Triple; Ini Session; End Session (U.S. time zone); Use End Session as Start Day
- Display and interactions: price-pane overlay behind/above candles; right-click profile > TPO Menu > Multiple > Merge+ / Merge- / Split+ / Split- / Reset All; no alerts
- Calculation / data requirements: TPO counts per 30-min period; volume/trade/delta summaries imply trade-level bid/ask data; not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — most complete article in the slice; defaults beyond 30 min / 60-min IB, VA % default and peak/valley algorithm absent
- Media: "representations in BOX and Profile mode" referenced, no URLs

## Coverage
- Articles fetched successfully: 38 of 38 (none failed; Absolute Levels and Gap Detector are thin articles, not fetch failures)
- Not explored: previous/next navigation links to articles outside this slice (Delta Bar neighbours, Unfinished Auction, Overlay Timeframe Candlestick/Highlight, Overlay Symbol, Regression Channel, Ratio Highlight, Volume Swing, Parabolic SAR, Tillson T3, Shift Candle, Price Chart Settings, Deep Swing); the Finder Window / Advanced Time & Sales / Big Trades Analysis tool pages referenced inside articles; image assets (no URLs were exposed in fetched text); the helpcenter category index itself.
