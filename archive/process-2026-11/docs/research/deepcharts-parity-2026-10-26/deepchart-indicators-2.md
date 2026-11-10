# DeepChart Pro — Indicators (articles 39–75)
Researched 2026-10-26 via WebFetch of official pages.

General notes that apply to every article in this slice (recorded once, not repeated per section):
- Every article shows page metadata "Published: Oct 26, 2026, 2:04 PM UTC" and an on-page "Updated: Oct 22, 2026". The published stamp appears to be a CMS render time (it postdates the update), so the article bodies should be treated as last revised Oct 22, 2026.
- No article in this slice names "DeepChart Pro" explicitly; all sit in the deepcharts.com help-center "Indicators" category, and the site footer lists Deepchart, DeepDOM and DeepGamma as separate products. Product is recorded as "DeepChart (desktop), inferred from category" unless the article says otherwise.
- No article in this slice carried a NEW or beta label, and none contained an image or video URL in the fetched content.
- Common "Subgraph" block seen on most classic indicators: Color / 2° (secondary) Color, Subgraph Style, Auto Color, Line Style, Line Width, Short Name, Use Secondary Axis; some add Name Label / Name Background / Value Label / Value Background / Include on Auto Center.

## Market Statistics
- Source: https://www.deepcharts.com/helpcenter/article/market-statistics
- Product: DeepChart (desktop), inferred from category; no DeepDOM/DeepGamma mention
- Dates: published Oct 26, 2026 2:04 PM UTC (page metadata) / updated Oct 22, 2026
- What it does: A statistics helper, not a plotted study. It analyses the data loaded on the reference chart to find the most and least frequent values of a chosen dataset (volume, orders, aggregate trades, or per-bar POC/Delta POC/volume) in user-defined range buckets, reporting AVG (average occurrences per range per day) and Dev (maximum observed). Its stated purpose is to pick meaningful thresholds for Big Trades, Volume Clusters, Significant POCs, Delta Filter Bars and Time & Sales.
- Settings:
  - Stat Mode — Trades | Bars / default not stated — statistics on trades or on bars/candles
  - Font Size — numeric / not stated — text size
  - % Dev. Std. — percentage; article suggests 0.5–1.5 (tight) or 2–3 (wide) / not stated — standard-deviation filter around the mean
  - Data Type — Volume | Order | Aggregate Trades / not stated — dataset for Trades mode
  - Filter Min / Filter Max — numeric / not stated — exclude values outside range
  - Initial Range / End Range / Step Range — numeric / not stated — bucket bounds and step (e.g., step 50 gives 0–50, 50–100 …)
  - Base Data Bar — POC | Delta POC | Volume / not stated — dataset for Bars mode
  - Initial Filter / End Filter — time of day / not stated — session window (e.g., skip first/last 15 minutes)
- Display and interactions: results shown as text range groupings on the chart (e.g., "300-350: AVG 9, Dev 17"); settings via settings icon; no colours, right-click or alerts described
- Calculation / data requirements: frequency count per bucket with std-dev filter; data needs not stated (Order / Aggregate Trades options imply trade-level data)
- Availability status: CONFIRMED CURRENT — live article describing a present configuration tool
- Documentation sufficiency: PARTIAL — no defaults, no exact formula for AVG/Dev, mode-to-setting mapping not stated
- Media: none

## Momentum Indicator
- Source: https://www.deepcharts.com/helpcenter/article/momentum-indicator
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Classic momentum study measuring how fast price has changed relative to N periods ago, with an optional average line overlay, to gauge trend strength, acceleration/deceleration and possible reversals.
- Settings:
  - Input Data — Close | Open | High | Low | Volume / not stated — series used
  - Length — periods / default 14 — momentum lookback
  - Average: Enable — on/off / not stated — show average line
  - Average Type — Simple | Exponential | Triangular | Weighted / not stated
  - Average Periods — periods / default 20
  - Subgraph: Momentum Color, Average Color, Secondary Color, Subgraph Style (options not listed), Line Style (not listed), Line Width, Use Secondary Axis
- Display and interactions: line study; secondary-axis option; pane placement not stated; settings icon only; no alerts mentioned
- Calculation / data requirements: no formula given; OHLCV only; tick/MBO not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no formula (difference vs ratio), style option lists missing
- Media: none

## Moving Average
- Source: https://www.deepcharts.com/helpcenter/article/moving-average
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Standard moving-average line over a chosen input series with four averaging types; includes an alert block.
- Settings:
  - Input — Close | Open | High | Low | Volume / not stated
  - Length — periods / default 21
  - Type Average — Simple | Exponential | Triangular | Weighted / not stated
  - Alert: Enable Alert Sound — on/off / not stated; Enable Alert Message — on/off (popup) / not stated; Alert Name — text / not stated
  - Subgraph: Moving Average Color, Secondary Color, Subgraph Style, Line Style, Line Width, Use Secondary Axis
- Display and interactions: overlay line on the chart; secondary axis toggle; settings icon; ALERTS supported (sound + popup) but the triggering event (presumably price cross) is not stated
- Calculation / data requirements: no formula; averaging types not defined; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — alert trigger condition and Triangular definition missing
- Media: none

## On Candle Stats
- Source: https://www.deepcharts.com/helpcenter/article/on-candle-stats
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Prints per-candle statistic text boxes (volume, delta, trade counts, extension, COT, ratio) at a chosen position relative to each candle, with delta-based colouring and ratio-based opacity.
- Settings:
  - Input Data — Volume | Order | Aggregate Volume / not stated — database
  - Filter Min — numeric / not stated; Filter Max — numeric / 0 = none
  - Font Size — numeric / not stated; Smaller Font Size — numeric minimum / not stated
  - Auto Text Format — on/off — thousands separators
  - Absolute Sign — on/off — hide +/- signs
  - Opacity Based on Ratio — on/off; Max Ratio — numeric / not stated
  - Color Text Based on Delta — on/off — green/red by delta sign
  - Tick Offset — ticks — gap between box and candle
  - Price Plot — High | Low | Center | Price Slope | Delta Sign — anchor position (Price Slope: high on bearish, low on bullish; Delta Sign: high on negative delta, low on positive)
  - Subgraph series (each: Series Style Text to show / Ignore to hide, background and text colour): Max./Min. Delta, Tot. Vol, Delta Vol, Tot. Trade, Delta Trade, Extension (tick range), COT High, COT Low, COT Bar, Bid-Ask/Vol (% delta), Ratio
- Display and interactions: overlay text boxes on candles; settings icon; no alerts
- Calculation / data requirements: Delta = ask volume (or trades) minus bid; COT High = cumulative delta from last low of bar to close; COT Low = from last high to close; COT Bar picks by bar direction; Ratio High/Low formula not given. Needs bid/ask-classified volume and trade counts (implied, not stated)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — Ratio and Bid-Ask/Vol formulas and defaults missing
- Media: none (article asks users to attach screenshots to support tickets)

## Overlay Chart
- Source: https://www.deepcharts.com/helpcenter/article/overlay-chart
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Draws a second instrument's chart, with its own bar type and timeframe (e.g., 30-minute over a 5-minute), either in a separate chart area or over the main chart. More customisable than Overlay Symbol.
- Settings:
  - Select Symbol — symbol picker / none
  - Parameter Type — Minutes | Days | Weekly | Monthly | Vol Bars | Range | Volume | Trade | Renko | Seconds | Point Figure | Delta / not stated — bar type
  - Param 1 — numeric — primary parameter for all types; Param 2 — numeric — second parameter for Vol Bars and Point Figure
  - Delta-based Color — on/off; Open/Close Based Border — on/off
  - Delta Input — Volume | Trades; Color Mode — Fade | Fixed; Std. Dev. for Coloring — numeric (Fade mode)
  - Subgraph: Change Border Color, Change Filling Color, Chart Style — Line | Candlestick | OHLC | Hidden | Candlebody, Border Width
  - Chart Area — select "Chart Area 1" to overlay on main; Use Secondary Axis — on/off
- Display and interactions: separate area or overlaid on Chart Area 1; secondary axis; settings icon, Select button, Subgraph item; no alerts
- Calculation / data requirements: delta colouring from Volume or Trades; Fade uses std-dev; no formula; bar types listed are the platform's full bar-type list
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; Fade colouring formula missing
- Media: none

## Overlay Symbol
- Source: https://www.deepcharts.com/helpcenter/article/overlay-symbol
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Simpler sibling of Overlay Chart: overlays another instrument using the main chart's timeframe (follows timeframe changes), in a separate area or on the main chart.
- Settings:
  - Select — symbol picker / none
  - Width based on volume — on/off; % Max Width Based on Volume — percent / not stated
  - Color based on Delta — on/off; Border based on Open/close — on/off
  - Delta input — Volume | Trades; Color mode — Fade | Fixed; Std. dev. for coloring — numeric
  - Subgraph: border/fill colours; Chart style — Line | Candlestick | OHLC | Hidden | Candlebody; Border thickness
  - Chart area 1 selection; Use sec. axis — on/off
- Display and interactions: separate area or main chart; secondary axis; settings icon; no alerts
- Calculation / data requirements: delta from Volume or Trades; volume-width scaling; no formula; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; the article references a figure that was not present
- Media: a figure "showing chart area 1" is referenced but no URL

## Overlay Timeframe Candlestick
- Source: https://www.deepcharts.com/helpcenter/article/overlay-timeframe-candlestick
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Aggregates lower-timeframe bars into higher-timeframe candles and draws them over the current chart in real time until the HTF bar closes; optional vertical line at each HTF close.
- Settings:
  - Chart Area — Horizontal (on price chart) | Vertical ("if supported"); Panel selector
  - Param type — timeframe type (examples Minute, Hour, Day; full list not shown); Param 1 — primary value (e.g., 5); Param 2 — optional secondary
  - Up bar colour; Down bar colour; Show filled bar — on/off (filled vs hollow)
  - Candle width; Border width; Opacity
  - Show vertical line on close — on/off
- Display and interactions: overlay candles; no interactions, no alerts described
- Calculation / data requirements: aggregation of LTF bars; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults or value ranges; Param type list incomplete
- Media: none

## Overlay Timeframe Highlight
- Source: https://www.deepcharts.com/helpcenter/article/overlay-timeframe-highlight
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Highlights higher-timeframe candle ranges on a lower-timeframe chart (body/shadow/background shading), optionally projects HTF high/low target lines and shows per-HTF-candle volume/trade summaries with bid/ask colouring.
- Settings:
  - Chart Area — Horizontal | Vertical (if supported); Panel selector
  - Param type / Param 1 / Param 2 — as Overlay Timeframe Candlestick
  - Color based on delta — on/off; Color mode — fading | solid; Std dev for coloring — numeric; Up bar / Down bar colours
  - Plot: Enable — on/off; Border width; Body opacity; Shadow opacity; Show background — on/off
  - Range Target: Target enabled — on/off; High color / Low color; Line width; Line style (solid, dash …); Extend line to left — on/off; Show text — on/off; Text color; Text size
  - Summary: Enable Summary — on/off; Volume Summary — on/off; Trade Summary — on/off ("if available"); Text Color; Ask Color / Bid Color; Summary text size; Summary to view — number of HTF candles
- Display and interactions: overlay shading plus projected lines and text; no interactions or alerts described
- Calculation / data requirements: aggregation into HTF segments; delta colouring needs order-flow delta; trade summary needs trade data ("if available"); not formally stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; summary content fields not specified
- Media: none

## Parabolic SAR
- Source: https://www.deepcharts.com/helpcenter/article/parabolic-sar
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Wilder's Parabolic SAR: dotted stop-and-reverse points below price in uptrends and above in downtrends.
- Settings:
  - Step — numeric / default 0.02 — acceleration factor
  - Maximum — numeric / default 0.20 — AF cap
  - Subgraph: Parabolic SAR Color, Secondary Color, Subgraph Style, Line Style, Line Width, Use Secondary Axis
- Display and interactions: overlay points; secondary axis; settings icon; no alerts
- Calculation / data requirements: standard Wilder method implied, formula not given; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — standard algorithm assumed; no formula or style options listed
- Media: none

## Pivot Points
- Source: https://www.deepcharts.com/helpcenter/article/pivot-points
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Plots pivot point plus R1, R2, S1, S2 from a prior period's high/low/close (daily, weekly, monthly or a custom timeframe/time window), with labelled lines.
- Settings:
  - Font Size — default 12.00; Line Width — default 1.00; Line Style — not listed; Label Align — not listed; Period to Show — default 1
  - Custom Reference – Timeframe: Enable — on/off; Param Type — not listed; Param Value — numeric
  - Colors: Pivot Point, R1, R2, S1, S2
  - Custom Time – Market Timezone: Enable — on/off; Ini Time — default 00:00:00; End Time — default 00:00:00
- Display and interactions: overlay lines with labels; settings icon; no alerts
- Calculation / data requirements: inputs are previous period H/L/C; pivot formula (classic/Fibonacci/etc.) not stated; no R3/S3; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — pivot formula variant not stated; Param Type options missing
- Media: none

## Price Chart Settings
- Source: https://www.deepcharts.com/helpcenter/article/price-chart-settings
- Product: DeepCharts (platform article; stated as DeepCharts); no DeepDOM/DeepGamma mention
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Platform article describing the Price Chart "indicator" (the main price series built from order-book transactions) and its display types, toggles and bar structures. It is the reference for chart display styles and bar types.
- Settings:
  - Display type (top-bar "Candlestick" button) — Candlestick (default) | Line Chart (connects closes) | OHLC (listed, undescribed) | Equi-Volume Bars (candle width ∝ volume) | Delta-Volume Bars (colour intensity ∝ delta: darker red = stronger aggressive selling, darker green = stronger aggressive buying; cited for absorption/exhaustion)
  - ETH Session — on/off / default not stated — on shows Electronic Trading Hours, off shows RTH only
  - Countdown Timer — on/off / default not stated — time to candle close shown bottom-right
  - Bar structures: Time-based (Seconds, Minutes, Daily, Weekly, Monthly; closes at period end); Range Bars (range in ticks, example 8; can close early if spread widens past range); VolBar / Volume Range Bar (Target ticks, example 8; Reversal ticks, example 4; closes only after counter-move of Reversal); Volume Bars (volume threshold, example 1,000 contracts); Trade Bars (number of trades, example 10, regardless of size); Delta Bars (closes on accumulated delta; threshold parameter not given)
  - Note: Overlay Chart's Parameter Type list adds Renko and Point Figure (two parameters) as bar types available for overlays, which this article does not list
- Display and interactions: top-bar button click only; no right-click/keyboard/drag; no axis, grid, crosshair, timezone, colour or data-loading settings described; no alerts
- Calculation / data requirements: delta modes require aggressor-classified (bid/ask) volume; not formally stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — bar-type list is usable, but defaults, Delta Bar parameter, Renko/P&F, candle colouring and all axis/session/timezone settings are missing
- Media: none

## Price Movement Levels
- Source: https://www.deepcharts.com/helpcenter/article/price-movement-levels
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Plots a ladder of percentage- (or fixed-step) based levels above (resistance) and below (support) a reference price such as the session open, with a zero line, optionally restricted to a custom session window.
- Settings:
  - Chart Area — Horizontal | Vertical (if supported); Panel selector
  - Days to load — sessions; Level based on — Open | Close | … (full list not given); Step mode — Percentual (others "if available"); Step value — percent or value; Font size; Text color; Minimum levels — count above/below
  - Support line color / style (solid, dash …) / width; Resistance line color / style / width; Zero line color / style / width
  - Custom Time Session (exchange time zone): Enable; Ini Time; End Time
- Display and interactions: overlay lines with % labels; no interactions, no alerts
- Calculation / data requirements: base price × step spacing; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; reference-price list incomplete
- Media: none

## Rate of Change (ROC)
- Source: https://www.deepcharts.com/helpcenter/article/rate-of-change
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Momentum oscillator showing percentage (or absolute) price change over N periods.
- Settings:
  - Period — periods / default 10
  - Use Percent — on/off / not stated — percent vs absolute change
  - Subgraph: ROC Color, Secondary Color, Subgraph Style, Line Style, Line Width, Use Secondary Axis
- Display and interactions: line; secondary axis; settings icon; no alerts
- Calculation / data requirements: no formula; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — formula implied (standard ROC) but not stated; input series not stated
- Media: none

## Ratio Highlight
- Source: https://www.deepcharts.com/helpcenter/article/ratio-highlight
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Marks vertical bars whose Ratio High (on bearish bars) or Ratio Low (on bullish bars) falls between user thresholds, as a buyer/seller exhaustion (absorption) signal derived from the ratio of trading activity between consecutive ticks at the bar extremes.
- Settings:
  - Ratio to highlight — "Bars" (default; Ratio High on bearish, Ratio Low on bullish); other modes implied but not documented
  - Min Ratio — numeric / not stated; Maximum Ratio — numeric / not stated
  - Bid Absorption Color (Ratio Low, seller exhaustion); Ask Absorption Color (Ratio High, buyer exhaustion); Opacity
- Display and interactions: bar highlight overlay; settings icon; no alerts
- Calculation / data requirements: ratio of volume between consecutive price ticks at the extreme (footprint-style); formula not given; needs bid/ask-classified per-price volume (implied)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: INSUFFICIENT — Ratio High/Low formula, lookback and defaults all missing
- Media: none

## Regression Channel
- Source: https://www.deepcharts.com/helpcenter/article/regression-channel
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Linear-regression centre line with upper/lower standard-deviation bands over N bars, or oriented by Zig Zag swings when in Zig Zag mode; colours switch by trend direction.
- Settings:
  - Mode — options not listed / not stated
  - Value Dev. Std. — numeric / default 1.00
  - Bars — count / default 100
  - Zig Zag Mode — enable/configure; Zig Zag Abs.Rev — default 0.50; Zig Zag Tick Rev./Highest-Lowest — default 22
  - MID / UP / DN lines: Line Width — default 2; Line Style — Solid | Dashed | Dotted | …; Positive Color; Negative Color
- Display and interactions: overlay channel; settings icon; no alerts
- Calculation / data requirements: least-squares regression plus std-dev bands; formula not given; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — Mode options and Zig Zag interaction not fully described
- Media: none

## Relative Strength Index (RSI)
- Source: https://www.deepcharts.com/helpcenter/article/relative-strength-index
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Wilder RSI on a 0–100 scale with optional average line and overbought/oversold level lines.
- Settings:
  - Input data — options not listed; Length — default 14
  - Average: Enable; Average Type — not listed; Length — default 20
  - Overbought Level — default 70; Oversold Level — default 30; Overbought Color; Oversold Color; Level Width — default 10 (units unstated)
  - Subgraph: RSI Color, Average Color, Secondary Color, Subgraph Style, Line Style, Line Width, Use Secondary Axis
- Display and interactions: curve, presumably lower pane (not stated); secondary axis; no alerts
- Calculation / data requirements: Wilder method implied; formula not given; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — input and average option lists missing; smoothing method unstated
- Media: none

## Session Imbalance
- Source: https://www.deepcharts.com/helpcenter/article/session-imbalance
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Initial-balance study: draws the high, low and midpoint of the first N minutes (default 60) of the session or of a custom start time, with optional 50% and 100% range extensions above/below, labels, and alerts per level group.
- Settings:
  - Number of Minutes — default 60
  - Custom Start Time — enable + time / not stated (example 00:00 Italian time for US futures)
  - Number of Days (0 - All) — numeric / not stated
  - Plot: High Color; Low Color; Mid Color; Line Width; Line Style — Solid | Dashed | Dotted | …; Text Size; Text Alignment
  - Enable 50% Extensions + colour; Enable 100% Extensions + colour
  - Alerts (HH/LL, 50% level, 100% level groups, each): Enable Alert Popup; Enable Alert Sound; Alert Sound Selection
- Display and interactions: overlay lines + labels; settings icon; ALERTS supported (popup + sound on price touching each level group)
- Calculation / data requirements: range of first N minutes; extensions at 50%/100% of range; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: SUFFICIENT for behaviour (defaults for colours/styles missing only)
- Media: none

## Session Marker
- Source: https://www.deepcharts.com/helpcenter/article/session-marker
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Marks the Asian, European and USA sessions with session high/low, open/close levels, an initial-imbalance range, shaded backgrounds and labels, plus an open marker coloured by direction.
- Settings:
  - Imbalance Minutes — default 60; Line Width — default 20; Line Style — not listed; Extended — on/off; Text Size — default 11.00; Text Color
  - Per session (Asian, European, USA): Enable; Start Session (USA default 15:30:00; others not stated); Session High Color; Session Low Color; Imbalance High Color; Imbalance Low Color; Open Color; Close Color; Session Range Background; Imbalance Range Background
  - Open Marker: Enable Marker; Positive Marker Color; Negative Marker Color
- Display and interactions: overlay lines, shaded ranges, text; settings icon; no alerts
- Calculation / data requirements: not described; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — session end times, timezone basis and marker logic not stated
- Media: none

## Shift Candle
- Source: https://www.deepcharts.com/helpcenter/article/shift-candle
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Detects reversal "Shift" candles using "Trinity" logic (bars after reversal, tick breakout, delta difference, POC distance, swing lookback), optionally confirmed by stacked imbalances; plots markers and fresh imbalance zones; sound and popup alerts (default message "Trinity Trigger").
- Settings:
  - Maximum number of bars after reversal; Minimum tick breakout; Minimum delta % difference; Minimum delta value difference; Maximum tick of POC distance; Highest/Lowest reversal bar — all numeric / defaults not stated
  - Marker: Tick offset; Plot price — e.g., Price slope (others not listed)
  - Imbalance: Enable; Minimum Imbalance % (example 150%); Minimum Volume Diff.; Include zero on imbalance; Min. Num. of Consecutive Imb.
  - Imbalance Fresh Zone: Buy color / Sell color
  - Alert Sound: Enable; Alert Name (profile); Message Popup: Enable; Message text — default "Trinity Trigger"
  - Display: Color / 2° Color; Subgraph Style (e.g., Square); Line Style / Width; Include on Auto Center
- Display and interactions: overlay markers and zones; ALERTS supported (sound + popup); no click/drag described
- Calculation / data requirements: needs delta, POC and bid/ask imbalance per price (footprint data), implied not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: INSUFFICIENT — the Trinity condition sequence and all defaults are undocumented
- Media: none

## Speed of Tape
- Source: https://www.deepcharts.com/helpcenter/article/speed-of-tape
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Measures activity intensity (volume, orders or trades) per N-second interval and draws it as bull/bear candles, with min/max and std-dev filters to isolate spikes.
- Settings:
  - Input Data — Volume | Order | Trades / not stated
  - Filter Min / Filter Max — numeric / not stated
  - Number Seconds — seconds (example 60) / not stated
  - Std Dev Per Filter — numeric / not stated
  - Subgraph: Bull Border, Bull Fill, Bear Border, Bear Fill, Subgraph Style (candlesticks), Line Style, Line Width, Short Name
- Display and interactions: candle-style series (pane not stated); settings icon; no alerts
- Calculation / data requirements: per-interval count; no formula; Order/Trades inputs imply trade-level data
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; bull/bear classification rule not stated
- Media: none

## Speed of Tape (Instant)
- Source: https://www.deepcharts.com/helpcenter/article/speed-of-tape-(instant)
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Real-time tape-velocity histogram in a separate lower panel: bar height = volume (or orders) per second over a rolling N-second window, coloured by delta sign (green/teal positive, red/pink negative); shows only the last few bars.
- Settings:
  - Bars to show — numeric / default 3
  - Scale min value — numeric / default 0
  - Line width — default 1; Plot reversed — on/off / default off
  - Delta Positive (default green/teal), Delta Negative, Delta Positive (Secondary), Delta Negative (Secondary) — colours
  - Input data — Volume | Order / default Volume
  - Filter min — numeric / not stated; Filter max — numeric / default 0 (no cap)
  - Display value — default "Total" (cumulative/average/other, not enumerated)
  - Number of seconds — default 10 (5–10 scalping, 15–30 swing suggested)
- Display and interactions: lower-pane histogram; settings icon; no alerts
- Calculation / data requirements: volume flow per window; needs delta (bid/ask) classification, implied
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — Display value options not enumerated; formula absent
- Media: none

## Standard Deviation
- Source: https://www.deepcharts.com/helpcenter/article/standard-deviation
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Rolling standard deviation of price over N periods as a volatility line.
- Settings:
  - Periods — default 14
  - Subgraph: Std. Dev Color, Secondary Color, Subgraph Style, Line Style, Line Width — default "02", Use Secondary Axis
- Display and interactions: line; secondary axis; no alerts
- Calculation / data requirements: no formula; input series not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — input series and population/sample choice unstated
- Media: none

## Stochastic Oscillator
- Source: https://www.deepcharts.com/helpcenter/article/stochastic-oscillator
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Lane stochastic with %K, smoothed %K and %D lines and overbought/oversold levels.
- Settings:
  - K Period — default 14; D Period — default 3; Smoothing Length — default 3
  - Overbought Level — default 80; Oversold Level — default 20; Overbought/Oversold Color; Level Width
  - Subgraph: K Line Color, D Line Color, Secondary Color, Subgraph Style, Line Style, Line Width, Use Secondary Axis
- Display and interactions: oscillator lines; secondary axis; no alerts
- Calculation / data requirements: standard formula implied, not given; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — smoothing average type unstated
- Media: none

## Stop Spotter
- Source: https://www.deepcharts.com/helpcenter/article/stop-spotter
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Flags possible stop-hunt bars by combining delta %, volume, volume increase, body size, price move, horizontal delta and stacked imbalances, evaluated N seconds before bar close; draws shape markers, optional position-size ("contract calculation") label, and fires sound/popup alerts.
- Settings:
  - Min. delta % — default 25; Min. volume — default 1500; Min. volume increase — default 500; Min. body ticks — default 6; Min price ticks increase — default 1; Min. horizontal delta — default 60; Min. % imbalance — default 200%; Min. number imbalance — default 2
  - Calculation Mode — default "Close" (other references not listed); Seconds To Close — default 15
  - Contract Calculation: Enable; Max loss; Tick value divider; Font Size; Back Color; Text Color; Text Color (secondary)
  - Alert Sound; Message Popup (no sub-settings listed)
  - Subgraph: Color; 2° Color (downward runs); Subgraph Style — Square (default) | Circle | Diamond | Cross | Triangle; Auto Color; Line Style; Line Width; Short Name
- Display and interactions: overlay shape markers + label; settings icon; ALERTS supported (sound + popup)
- Calculation / data requirements: needs bid/ask volume per price (horizontal delta, imbalances), implied; logic sequence not given
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — defaults are good, but the combination logic (AND/OR, lookback for "recent bars") is unstated
- Media: none

## Super Trend
- Source: https://www.deepcharts.com/helpcenter/article/super-trend
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: ATR-based SuperTrend line acting as dynamic support/resistance, colour-switching with trend, optional candle recolouring, and sound/message alerts on trend change.
- Settings:
  - Length — default 10 (ATR period); Multiplier — default 3.00
  - Chart Area — Horizontal | Vertical; Use Sec. Axis — on/off
  - Enable Alert Sound; Alert Name; Enable Message
  - Subgraph: Color (bull); 2° Color (bear); Subgraph Style — default Line; Auto Color — default None; Line Style — default Solid; Line Width — default 1; Short Name; Name Label; Name Background; Value Label; Value Background; Chart Color for Marker (recolour candles by trend); Include on Auto Center
- Display and interactions: overlay line; ALERTS supported (sound + message on each trend change)
- Calculation / data requirements: ATR formula and band logic not given; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — ATR smoothing and band flip rule unstated
- Media: none

## Super Trend Difference
- Source: https://www.deepcharts.com/helpcenter/article/super-trend-difference
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Histogram of (price − SuperTrend line) in a separate panel, signed-coloured.
- Settings:
  - Length — default 10; Multiplier — default 3.00
  - Chart Area — Horizontal (panel above/below) | Vertical (beside); Use Sec. Axis
  - Subgraph: Color (positive); 2° Color (negative); Subgraph Style — histogram bars; Auto Color — "+/-"; Line Style — Solid; Line Width — default 4; Short Name
- Display and interactions: lower/side panel histogram; no alerts
- Calculation / data requirements: price reference (close?) not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL
- Media: none

## Swing Point
- Source: https://www.deepcharts.com/helpcenter/article/swing-point
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Fractal-style swing high/low detection with left/right confirmation bars; draws horizontal lines and optional labels at each swing.
- Settings:
  - Left Bars — default 2; Right Bars — default 2; Filter Swing — on/off (criteria undisclosed)
  - Line Width — default 2; Line Style — default Dash; High Color; Low Color; Text Tick Offset — default 1; Text Size — default 11.00; High Text Color; Low Text Color
- Display and interactions: overlay lines/labels; no alerts
- Calculation / data requirements: swing high = high with lower highs on L/R bars; data needs not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — Filter Swing criteria and line extension rule unstated
- Media: none

## Templates and Workspaces
- Source: https://www.deepcharts.com/helpcenter/article/templates-and-workspaces
- Product: DeepCharts (platform article)
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Very short platform note. A chart Template stores one chart's setup (indicators, styles, settings) and is saved/loaded by right-clicking the chart and choosing "Save Template" / "Load". A Workspace stores the entire layout (multiple charts, indicators, profiles) and is managed from the workspace management panel. Both can be saved locally or to the cloud.
- Settings: none listed (no defaults, no file locations, no auto-save, no sharing/export, no hotkeys, no multi-monitor behaviour)
- Display and interactions: right-click on chart → Load / Save Template; workspace panel for workspaces
- Calculation / data requirements: not applicable
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: INSUFFICIENT — behaviours beyond save/load (default template, indicator-only templates, cloud sync semantics) are undocumented
- Media: none

## Text on Chart
- Source: https://www.deepcharts.com/helpcenter/article/text-on-chart
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Displays a free-text note on the chart as an indicator.
- Settings: Font Size; Text Color; Back Color; Text — all without defaults/ranges
- Display and interactions: position/anchoring/move behaviour not described; no alerts
- Calculation / data requirements: none
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: INSUFFICIENT — placement and positioning undocumented
- Media: none

## Tillson T3
- Source: https://www.deepcharts.com/helpcenter/article/tillson-t3
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Tillson T3 multi-stage EMA smoothing with volume factor; slope-coloured line.
- Settings:
  - Length — default 14; Volume factor — 0–1 / default 0.618; Input data — High | Low | Open | Close | Volume / default Close
  - Subgraph: Color (bull); 2° Color (bear); Subgraph Style — Line; Auto Color — Slope; Line Style — Solid | Dash / default Solid; Line Width — default 1; Short Name
- Display and interactions: overlay line (pane not stated); no alerts
- Calculation / data requirements: "multi-stage EMA with volume factor"; no formula; article's description of the volume factor's effect is self-contradictory
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — standard T3 assumed; stage count not stated
- Media: none

## Unfinished Auction
- Source: https://www.deepcharts.com/helpcenter/article/unfinished-auction
- Product: DeepChart (article says "Unfinished Auction indicator from DeepChart")
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Marks bars whose extreme tick still shows volume on the "wrong" side (bid volume at the high = Bad High; ask volume at the low = Bad Low) with a rectangle and extension lines, treating them as levels likely to be revisited. Optional minimum-volume filter, daily reset and stop-at-wick-touch for extensions.
- Settings:
  - Days to Load; Line Width; Color Bad High / Bad Low; Show rectangle — on/off; Show background — on/off; Opacity
  - Filter: mode manual with minimum volume
  - Extend: extend lines; reset at start of each day — on/off; stop at intersection with following candle's shadow — on/off
- Display and interactions: overlay rectangles and lines; settings icon; no alerts
- Calculation / data requirements: per-price bid/ask volume at bar extremes (footprint data) required; stated conceptually
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — detection rule is clear; defaults and the "Use Case Example" (empty heading) missing
- Media: an example image is referenced ("in the example below") but no URL was present

## Volume
- Source: https://www.deepcharts.com/helpcenter/article/volume
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Per-bar volume histogram with six background colouring modes (incl. delta fading and delta range), seconds-based volume for acceleration, threshold/absorption markers with alerts, and an average-volume line.
- Settings:
  - Input data — Volume | Order | Aggregate Trade; Filter Min; Filter Max (0 = none)
  - Calculation Based on Seconds — on/off; Number of Seconds (example 5)
  - Minimum Tot Volume; Background Mode — None | Fade | Delta Fading | Delta Range | Volume Slope | Price Slope; Delta Input Data — Volume | Trade; Delta Range (sub-dialog of value ranges, border takes peak-delta colour); Neutral Color; Text Settings (size, colour)
  - Markers: Volume Max; Diff. Vol (drop from peak); Max. Delta; Diff. Delta; Total Delta Absorption — on/off (peak then opposite-sign close); Calculation on Close — on/off; Marker Color (Bid vs Ask absorption, opacity); Marker Alert — sound + popup
  - Average Volume: enable; number of days
- Display and interactions: lower-pane histogram; ALERTS supported via Marker Alert
- Calculation / data requirements: delta needs bid/ask classification (implied); formulas not given
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; marker thresholds' units unclear
- Media: none

## Volume Swing
- Source: https://www.deepcharts.com/helpcenter/article/volume-swing
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: ZigZag swing structure annotated with per-leg volume, delta volume, delta trades, volume-per-tick and extension; optional histogram, "all-in-one" combined display, auto NOE (No Effort) / NOR (No Result) labels, high/low and end-retracement lines, trend bands (Weak/Medium/Strong) and level lines.
- Settings:
  - Input Data — Volume | Order | Aggregated volume; Filter Min / Max
  - Zig Zag Mode — Absolute Reversal | Tick Reversal; Zig Zag Rev. & Absolute (%); Zig Zag Tick Rev. (ticks); Color Up / Down; Line Width
  - Text Size; Text Offset; Max Bars to View
  - First–Fourth Labels (each): Enabled; Text — Volume | Delta volume | Delta trade | Vol per tick | Extention [sic]; Positive / Negative Color
  - Display Mode — Lines | Bars | Lines and Bars; Histogram Value — Delta Volume | Delta trade | Vol per tick | Extension; All-in-one — None | Vol delta trade | Vol delta | Volume; Show Sign — Positive | Negative | Based Delta | Based Delta (duplicate in source); Color Mode — Fixed | Fading colour | Delta fading; Std. Dev. for Coloring
  - All-in-one colours: Volume Line; Positive/Negative Delta Vol.; Positive/Negative Delta Trade
  - High/Low Line: Enabled; Show End Retracement; Line Width; Line Color; End Retrace Color; Line Style — Solid | Dash | Dots | Dash Dot | Dash Dot Dot
  - Trend Detector: Enable Trend; Mode — Weak | Medium | Strong; Trend Up/Down Color; Background Opacity
  - Level: Level Enable; Level Value; Level Line Width / Color / Style
- Display and interactions: overlay lines/labels plus histogram; no alerts
- Calculation / data requirements: NOE/NOR rules described qualitatively; needs bid/ask volume and trade counts (implied)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — no defaults; NOE/NOR thresholds and trend-mode definitions missing
- Media: none

## Volume/Delta Sprint
- Source: https://www.deepcharts.com/helpcenter/article/volume-delta-sprint
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Lower-panel histogram of cumulative volume and delta over a rolling Length of bars with optional MA smoothing and delta colour mode.
- Settings:
  - Input Data — Volume | Order | Trade; Filter Min / Max; Length — default 10; Delta Color Mode — Fading | Fixed
  - Smoothing: Enable; Average Type — Simple | Exponential | Triangular | Weighted; Length
  - Subgraph: Color; 2° Color; Subgraph Style — Bars; Auto Color — "+/-"; Line Style — Solid; Line Width — default 3; Short Name
- Display and interactions: separate lower panel; no alerts
- Calculation / data requirements: rolling sum; delta needs bid/ask (implied)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — volume vs delta series selection unclear
- Media: none

## VWAP Envelopes
- Source: https://www.deepcharts.com/helpcenter/article/vwap-envelopes
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Rolling (not midnight-anchored) VWAP over the last n days or n minutes with three band pairs by standard deviation or fixed percentage; matches the Daily Volume Profile VWAP only at session end.
- Settings:
  - Period Mode — Daily | Minutes; Period Value — n
  - Envelope Mode — Standard Deviation | Price Percentage
  - 1st / 2nd / 3rd Standard Val — numeric / not stated (bands 1UP/1DW, 2UP/2DW, 3UP/3DW)
  - Subgraph: VWAP Color; 1UP/1DW, 2UP/2DW, 3UP/3DW Colors; Line Style — solid | dotted | dashed; Line Width; Short Name; hide a band via Series Style → Ignore
- Display and interactions: overlay lines; no alerts
- Calculation / data requirements: rolling-window VWAP; std-dev basis not specified; needs trade volume
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — window semantics in Daily mode and std-dev computation not specified
- Media: none

## William%R
- Source: https://www.deepcharts.com/helpcenter/article/william-r
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Williams %R oscillator with optional smoothing average and middle/low/high level lines; article presents the scale as 0–100 (not −100–0).
- Settings:
  - Length — default 14
  - Average: Enable; Average Type — Simple | Exponential | Triangular | Weighted; Length — default 20
  - Middle Level — default 50; Low Level — default 20; High Level — default 80; level colours; Level Width — default 1
  - Subgraph: Color; 2° Color (average); Subgraph Style — Line (dots, bars …); Auto Color — Slope; Line Style — Solid | dashed | dotted; Line Width — default 1; Short Name — default "W%R"
- Display and interactions: oscillator lines; no alerts
- Calculation / data requirements: close vs high-low range; article inconsistency ("below -20" vs 0–100 scale)
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — scale/sign convention ambiguous
- Media: none

## Zig Zag
- Source: https://www.deepcharts.com/helpcenter/article/zig-zag
- Product: DeepChart (desktop), inferred from category
- Dates: published Oct 26, 2026 / updated Oct 22, 2026
- What it does: Swing-connecting ZigZag with three detection modes and optional Fibonacci-style retracement lines (38.2/50/61.8/75%) off the last swing.
- Settings:
  - Zig Zag Mode — Highest lowest | Absolute reversal | Tick reversal
  - Zig Zag Abs. Rev — percent / default 0.50%
  - Zig Zag Tick Rev./Highest Lowest — ticks (default 10 in Tick mode) or lookback bars (Highest Lowest)
  - Color Up; Color Down; Line Width — default 2
  - Retracement: Background Color; Font Size — default 11.00; Font Color; Line Width — default 1; Line Color; Show 38.2% / 50% / 61.8% / 75% — on/off; Extend Right — on/off
  - Subgraph: Color; 2° Color; Subgraph Style — default Ignore (Bars …); Auto Color — +/- | Bars | Ignore; Line Style — Solid | dashed | dotted; Line Width; Short Name
- Display and interactions: overlay lines and retracement levels; no alerts
- Calculation / data requirements: mode rules described; repaint/confirmation behaviour not stated
- Availability status: CONFIRMED CURRENT
- Documentation sufficiency: PARTIAL — Highest-Lowest confirmation and retracement anchor not fully specified
- Media: none

## Coverage
- Articles fetched successfully: 37 of 37 (none failed). Observed article-order discrepancy: the on-page prev/next links do not follow the slug order given in the brief (e.g., Overlay Symbol sits between Zig Zag and Donchian Channel; Tillson T3 between Market Profile and Bollinger Bands), so "articles 39–75" is the brief's numbering, not the site's.
- Not explored: the Indicators category index itself; neighbouring articles linked by prev/next that are outside this slice (MACD Indicator, Keltner Channel, Candlestick Bar, Donchian Channel, Chaikin A/D, Know Sure Thing, FVG Identifier, Linear Regression, Auction Gap Tracker, How to Change the Layout of Indicators, Dynamic POC, Important Levels, Delta Cumulative Candlestick/Histogram, Inverse Cyber Cycle, Different Types of Input Data for Indicators, Big Trades, Gap Detector, Confluence Identifier, Bar POC Indicator, Market Profile, Bollinger Bands, ADR Target); the "Data base type" wiki referenced by Volume Swing; features/pricing/changelog pages; tools referenced by name only (Big Trades, Volume Clusters, Significant POCs, Delta Filter Bars, Time & Sales, Daily Volume Profile, Order Flow Analyzer/Footprint).
