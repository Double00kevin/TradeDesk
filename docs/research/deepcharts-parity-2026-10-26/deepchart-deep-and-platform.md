# DeepChart Pro — Deep Indicators, platform, pricing
Researched 2026-10-26 via WebFetch of official pages.

Method note: WebFetch returns a model-produced digest of each page, not raw HTML. The digest consistently refused verbatim reproduction, so option names below are as the digest quoted them; wording of explanations is paraphrased. Every help-center page carries two dates: "Updated: Oct 21, 2026" in the body and a site-wide "Published Oct 26, 2026, 2:04 PM UTC" in metadata (the latter is the site render time, not an article date). No article in this slice stated default values for any setting; "default" is listed only where the page said so. No images or videos were described in any digest (some pages reference "See Image" without alt text).

## Part 1 — Deep Indicators

Index: https://www.deepcharts.com/helpcenter/deepindicators — heading "Deep Indicators", subheading "Indicators created by Deepcharts Team". 12 articles, all fetched:
- Deep Delta — https://www.deepcharts.com/helpcenter/article/deep-delta
- Deep Pattern Builder — https://www.deepcharts.com/helpcenter/article/deep-pattern-builder
- Deep Print (Footprint®) — https://www.deepcharts.com/helpcenter/article/deep-print-(footprint®)
- Deep Profile (Volume / Delta Profile) — https://www.deepcharts.com/helpcenter/article/deep-profile
- Deep Profile Swing — https://www.deepcharts.com/helpcenter/article/deep-profile-swing
- Deep Profile Values — https://www.deepcharts.com/helpcenter/article/deep-profile-values
- Deep Stats — https://www.deepcharts.com/helpcenter/article/deep-stats
- Deep Trades - Deepchart — https://www.deepcharts.com/helpcenter/article/deep-trades-deepchart
- Deep V-Tracker — https://www.deepcharts.com/helpcenter/article/deep-v-tracker
- Deep Wall — https://www.deepcharts.com/helpcenter/article/deep-wall
- Deep-M Effort (NQ) — https://www.deepcharts.com/helpcenter/article/deep-m-effort-(nq)
- Deep-M IVB — https://www.deepcharts.com/helpcenter/article/deep-m-ivb

### Deep Delta
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-delta — DeepChart (Deepcharts) — Updated Oct 21, 2026.
- What it does: "advanced evolution of the classic Delta Bars indicator". Lets the user apply filters to delta values and run up to four separate filtered delta ranges, so small, medium and large delta activity inside one candle can be separated (a "Delta Filter Bars" function).
- Settings:
  - `Input Data — Volume / Aggregate Trades / Trades / Order — Volume = total traded volume per price level; Aggregate Trades = trade volume combined at the same price level; Trades = number of transactions per level; Order = buy and sell order quantities per level`
  - `Delta Mode — Classic Mode / Multi-Range Mode — Classic = standard Delta Bars, no filters; Multi-Range = enables the filtered ranges`
  - `Range 1..4 — each: enable/disable, optional Min filter, optional Max filter — Max = 0 means no max filter (exact field labels not given)`
  - `Threshold > Level-settings — up to two horizontal lines at a positive and a negative delta level, colour and style customizable — numeric fields not named`
  - `Threshold > Marker — on/off, user-set threshold — vertical markers when both the minimum and maximum delta of the bar reach the threshold (opposing pushes in one bar; a push "absorbed by leaving a shadow")`
  - `Subgraph — colour per Range; colour for the Maximum Positive and Negative Delta shadow; Line Thickness (body and shadow size per range)`
- Display and interactions: separate subgraph (delta bars with "shadows" for max positive/negative delta per bar). No right-click, alert, chart-area, days-to-load or DOM variant documented.
- Calculation / data requirements: needs bid/ask-classified trade data (delta); "Order" input implies order-level (MBO-style) data, but the page does not say so. Multi-range computation not explained.
- Availability status: CONFIRMED CURRENT (listed in help center, Oct 21 2026 update; "Deep Delta" named on the features page).
- Documentation sufficiency: PARTIAL — no defaults, no numeric field names, no explanation of how a range's min/max filter is applied, no data requirement statement.
- Media described: none.

### Deep Pattern Builder
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-pattern-builder — DeepChart — Updated Oct 21, 2026.
- What it does: builds custom trading logic from relational conditions and automatically backtests it in a built-in simulation engine ("Pattern Builder & Auto-Backtester" on pricing). Requires Deep Stats applied to the chart first.
- Condition logic (every documented element):
  - Input types: `Unused`, `Reference`, `Indicator`, `Constant`.
  - Reference (candle values): Open, Close, High, Low, Bid Volume, Bid NT, Ask Volume, Ask NT, Total Volume, Total NT, Delta Volume, Delta NT, Low–High Ticks, Open–Close Ticks, POC Price %, POC Total Volume, POC on Shadow, Cumulative Delta Volume. Option `Previous Bar` loads the prior candle's value.
  - Indicator: value pulled from another chart indicator; requires `Indicator ID` and `Subgraph ID` (read from the source indicator's settings).
  - Constant: manually entered number.
  - Up to 4 inputs per condition (A, B, C, D). `Math Operator 1` combines A and B, `Math Operator 2` combines C and D; math operators: addition, subtraction, multiplication, division. `Logical Operator` compares the AB result with the CD result: >, >=, =, <>, <, <=.
  - Documented examples: constant 40 vs 30; Open − Close = 10 (10-tick bearish candle); Deep Stats Delta = −30 (aggressive selling).
  - Up to 4 conditions, each with an `Enable` toggle.
- Composition rules (`Combine Mode`): `OR (Simple)` — any condition true; `AND (Simple)` — all true; `AND + OR (Advanced)` — grouped logic such as (C1 OR C2) AND (C3 OR C4), up to four conditions. `Calculate on Close` — evaluate only after candle close.
- `Imbalance Filter` — section exists; "configured similarly to the Imbalance Tracker indicator"; no fields listed.
- Plot settings: `Plot Type — Marker / Background / Series & Background`; `Days to Load — number of historical days to calculate (no max stated)`; `Plot Price — High (above candle) / Low (below candle) / Current (at close) / Mid Price (middle of wick)`; `Color`; `Opacity (background)`. Subgraph: `Color` (bid marker), `2 Color` (ask marker), marker style.
- Alerts: created under Options → Add Alert; then appears in the alert list inside Deep Pattern Builder. No other alert fields documented.
- Simulation (automatic backtesting): `Enable`; `Entry Type — Market / Half Bar / Ticks from Close` (Ticks from Close = limit order X ticks from candle close; Half Bar not explained); `Side — Buy / Sell`; `Allow Multiple Entries` (new signals open additional positions while one is active); `Entry Expiration (Bars)` (unfilled orders cancelled after N bars; example 2); `Stop (Ticks)` fixed stop; `Trailing Stop — Enable / Trigger (Ticks) / Offset (Ticks)`; `Targets — multiple, each in ticks (count not stated)`; `Move to Break Even (B/E)` once a target is reached.
- Running a backtest: Apply and Save → right-click chart → Autotrading → Execute Backtest → performance report generated. Right-click options: clear results, view previous backtests, save report. Report metrics NOT listed on the page.
- Calculation / data requirements: Deep Stats on chart; candle values incl. bid/ask volume, NT (number of trades), POC and CVD, so bid/ask-classified tick data is implied. Chart/bar type restrictions not stated.
- Availability status: CONFIRMED CURRENT (help center Oct 21 2026; named on features and pricing pages).
- Documentation sufficiency: PARTIAL — no defaults; performance-report metrics, Half Bar logic, Imbalance Filter fields, max targets and max Days to Load are undocumented.
- Media described: none.

### Deep Print (Footprint®)
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-print-(footprint®) — DeepChart — Updated Oct 21, 2026.
- What it does: Bid and Ask footprint chart showing executed orders at each price level inside a candle (price + volume + order flow); used for buyer/seller acceleration, absorption/depletion, bid/ask dominance per tick.
- Settings (every documented one):
  - General: `Type — Volume / Ask/Bid Split / Delta / Delta + Total Volume`; `Mode — Profile / Box`.
  - Data Settings: `Input Type — Volume / Aggregate Volume / Order / Num Trades`; `Min / Max filter` (drops values outside the range).
  - Tick Grouping: `Grouping — Automatic / Manual`; `Auto Group Factor`; `Manual Ticks`; `Group Mode — Fixed / Based on Open/Close`.
  - Plot Settings: `Bar Marker Width`; `Outside Bar Style — Bar / Body`; `Marker Alignment — right / center`; `Outer Edge Mode — draws a border outlining the candle body (values not listed)`.
  - Background: `Coloration Mode — None / Fixed / Fading / More Colors` (More Colors: set Range Definition to USER, then "Open Settings"); `Color Calculation — Volume / Delta / Imbalance / Dominant Volume / Dominant Volume Delta`; imbalance options: `MIn. Vol. Diff. For Imbalance` (minimum bid/ask difference to count as imbalance), `Include Zero on Imbalance`, `Color Only Dominant Side`, `Background Inferior Side` (colour of the non-dominant side); `Border Width` (px); `Opacity`.
  - Text: `Font size`; `Text Format — Automatic / Normal / K`; `Dynamic Text Size`; show zero values on/off.
  - Color and Range: fixed `Volume`, `Bid`, `Ask` colours; range `Automatic` or user-defined.
  - Point of Control: Volume POC `Enable / Border Color / Border Width`; Delta POC `Enable / Minimum Delta / Ask Border Color / Bid Border Color / Border Width`.
  - Value Area: `Enable`; `% Value Area` (e.g. 70%); `Highlight`; `OutSide Color`; `Show Line`; `Line Color`; `Line Width`.
  - Single Print: `Enable`; `Single Print Min Value`; `Enable Only On High Or Low`; `Border Width`; `Border Color`.
  - Ratio: `Enabled`; `Tick Offset` (from bar high/low); `Text Color`; `Text Size`; `Min Ratio`; `Maximum Ratio`.
  - Volume Cluster: `Enable`; `Min. Volume`; `Increase Volume Based on Tick Grouped`; `Line Width`; `Back Color`; `Opacity`.
  - Pull Back: `Enable`; `Pullback Min Source Bar Ticks`; `Pullback Min Pullback Ticks`; `Bar Color`.
  - Alert Settings: `Enable Sound`; `Alert Sound` (several options); `Enable Message`; `Alert Message`; `Alert Minimum Volume`.
  - Multi-Column: up to 4 Deep Print columns side by side — add several Deep Print indicators, Sizing >> Multi Column, set number of columns, assign a unique position to each, customize independently.
- Display and interactions: Profile or Box rendering, background colouring, text per cell, POC/VA/single-print/cluster/pullback overlays, sound + popup alerts. No right-click or DOM variant documented. NOT documented: a per-bar statistics row (Deep Stats is the separate statistics indicator), diagonal vs same-level imbalance choice, stacked-imbalance count, imbalance ratio percentage.
- Calculation / data requirements: bid/ask-classified tick data (Input Type "Order" implies order-level data); not stated explicitly.
- Availability status: CONFIRMED CURRENT (help center; "Deep Print"/"Deep Prints" on features page; "Classic Footprint, Orderflow Profile, Delta Profile, Big Trades" listed under it).
- Documentation sufficiency: PARTIAL — settings list is extensive but has no defaults, no imbalance ratio/diagonal/stacked definition, no Outer Edge Mode values, no data-requirement statement.
- Media described: none.

### Deep Profile (Volume / Delta Profile)
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-profile — DeepChart — Updated Oct 21, 2026.
- What it does: volume-by-price and delta profiles; each toolbar profile button is the same indicator with different settings.
- Settings:
  - `VBP Type — Volume Profile / Ask/Bid Volume Profile / Delta Profile / Delta and Total Volume (delta left, total right)`
  - `VBP Period — Latest / Multiple (one per day, session or hour) / Composite (all loaded data) / Visible (follows visible range) / Custom (drawn over a selected area via the left-toolbar shortcut)`
  - `Length Type / Length Value — Minute, Daily, Weekly, Monthly units; e.g. Multiple + Days + 2 = new profile every two days`
  - `Input Data — Volume / Order / Aggregate / Number of Trades`
  - `Min Filter / Max Filter — size thresholds (e.g. Aggregate Trades + Min 20 excludes orders under 20 contracts)`
  - `Tick Grouping > Auto Grouping — Automatic (bar height follows chart price scale; levels shift on zoom) / Manual (Auto Group Factor × Manual Tick; e.g. Manual Tick 5, factor 2 = one bar per 10 ticks). Article recommends Manual with Manual Tick 1 to keep levels fixed`
  - `Filter Mode — Splitted (several profiles per day, e.g. ETH and RTH) / Triple with Filter Time: Custom (three custom time ranges per day); session times in the exchange time zone`
  - POC: `Enable`; `Highlight Enable / Highlight Color`; `Show Line` (line type `Developing` shows historical POC path); `Extended Line Till End Window`; line colour and width.
  - Peak and Valley: peaks (high-volume nodes, example red) and valleys (low-volume nodes, example green); colours, styles, `sensitivity` (higher = fewer, more significant nodes).
- Display and interactions: right-click a profile → last menu option → `Merge-` (with previous), `Merge+` (with next), `Split-`, `Split+`, `Reset`. No alerts or DOM variant documented.
- Calculation / data requirements: tick data with bid/ask classification for delta; none stated.
- Availability status: CONFIRMED CURRENT (help center; "Volume Profile", "Delta Profiles" on features page; preset toolbar buttons OF-VP, D-VP, D-DP, W-VP, W-DP, C-VP in Chart Window article).
- Documentation sufficiency: PARTIAL — no defaults, no value-area or VWAP section here (covered in Deep Profile Values), no data requirement.
- Media described: none.

### Deep Profile Swing
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-profile-swing — DeepChart — Updated Oct 21, 2026 ("Deep Swing Profile" on features page).
- What it does: automatically plots a volume profile over each price swing; highlights swing VWAP and volume near supply/demand zones or Break-of-Structure points.
- Settings:
  - `Vbp Type — total volume / ask-bid / delta / delta + total / delta as % of total`
  - `Length Type — Swing (profile per swing) / VWAP (profile over VWAP within the swing)`
  - `Include Reversal Bar — on/off — include the bar that starts a new swing`
  - `Display Mode — Profile And Lines / Lines Only`
  - `Swing Type — Left Right Bar / Highest Lowest / Reversal Absolute / Reversal Tick`
  - `Abs. Rev — min price move confirming a reversal (Reversal Absolute)`
  - `Tick Rev./Highest Lowest — tick count for Reversal Tick and for Highest Lowest`
  - `Right Bar — bars to the right validating a swing (Left Right Bar)`
  - `Swing Stop Settings — mirror of the swing settings defining the end of a swing; Enable Stop Swing on/off`
  - VWAP Swing: `Swing Min Ticks`; `Swing Max Ticks` (closes current swing, starts new); `VWAP Break Ticks` (after a break the swing VWAP is no longer plotted)
- Display and interactions: profile + key-level lines per swing. No colours, right-click, alerts documented. "Examples" and "Next Sections" headings are empty placeholders.
- Calculation / data requirements: tick volume with bid/ask for delta; not stated.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL — placeholders, no defaults, no colour/alert details.
- Media described: none.

### Deep Profile Values
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-profile-values — DeepChart — Updated Oct 21, 2026.
- What it does: plots the key values of a volume profile (POC, Value Area, VWAP + standard deviations, peaks/valleys, summary stats) without drawing the distribution.
- Settings:
  - General: `Vbp Period — Composite / Multiples / Visible / Personalized`; `Length Type — Minutes / Days / Weeks / Months / Volume`; `Length Value`; `Custom Period > Start Date/Time` (Personalized).
  - Data: `Input Data — Volume / Order / Aggregate Trades / Number of Trades`; `Filter Min / Max Filter`.
  - Auto Grouping: `Automatic / Manual`; `Grouping Factor` (auto); `Tick in Manual`.
  - Plot: `Number of Profiles` (how many profiles' values display).
  - POC: `Enable`; `Show Line — Show (fixed) / Developing (moving) / Extend Shifted (highlights shift zones)`; `Extend Line — None / Till Interaction / Till End Window`; `Line Color`; `Line Width`; `Dev. POC Start Time`; `Shifted POC Tick Grouping`; `Opacity POC Grouping`.
  - Value Area: `Enable`; `% Value Area` (e.g. 70%); `Show Line`; `Developing`; `Extend line` (labelled "Till End Interaction" here); `Line Color`; `Line Width`.
  - Peaks and Valleys: `Sensitivity`; `Exclude High/Low`; per type `Enable / Minimum Volume / Extend Line / Line Width / Line Color`.
  - VWAP: `Enable`; `Extend Line`; `Line Color`; `Line Width`; `Developing VWAP`; `Enable Bands`; `Envelope Settings` (1st/2nd/3rd standard deviation bands = typical/elevated/extreme deviation).
  - Summary: `Enable-Summary`; `Volume Summary`; `Trade Summary`; `Text Color`; `Ask Color`; `Bid Color` — per-profile stats (volume, delta, trades, ticks).
  - Customized Timetable: `Filter Mode — None / Filter / Split (e.g. ETH vs RTH)`; `Ini Session`; `End Session` — stated as U.S. Eastern time (contrast: Deep Profile article says exchange time zone).
- Display and interactions: lines/labels only; no alerts, right-click or DOM variant documented. Label inconsistencies noted on the page.
- Calculation / data requirements: links to a separate input-data-types article; none stated.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL — no defaults; VA calculation method, VWAP anchoring beyond period, and time-zone inconsistency unresolved.
- Media described: none.

### Deep Stats
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-stats — DeepChart — Updated Oct 21, 2026.
- What it does: multi-row per-bar statistics table ("Order Flow header") drawn as text cells on the chart; prerequisite for Deep Pattern Builder.
- Settings:
  - `Input Data — Volume / Order / Aggregate Trades`; `Min Filter`; `Max Filter (0 = none)`
  - Plot: `Dev. std. for Coloring` (higher = more intense cell colouring); text size and colour; `Auto Text Format` (compact text); invert order of enabled cells.
  - Settings-Header: Order Flow header on/off, background colour, text colour, size.
  - Threshold: per value, enable + colour; cells meeting it are highlighted.
  - Subgraphs: per value enable/hide (Series style `Text` to show, `Ignore` to hide), background and text colour, line thickness (cell outline).
- Values: Tot Vol, Bid Vol, Ask Vol, Delta Vol, Max Delta Vol, Min Delta Vol, Tot NT, Delta NT (ask trades − bid trades), Delta HL (ticks high−low), Vol(s) (volume per second), Time(s) (bar duration s), Delta % (delta/total×100), Delta Dly (cumulative volume delta), COT H / COT L (cumulative delta from the bar's last high/low to its close), COT Bar (COT H on bullish, COT L on bearish bars), Bar Ratio / High Ratio / Low Ratio (penultimate vs last tick on ask/bid side, exhaustion flag), Total Effort (volume relative to bar width), Delta Effort (delta relative to bar width).
- Display and interactions: text grid in its own area; thresholds colour cells. No alerts, right-click or DOM variant.
- Calculation / data requirements: bid/ask-classified ticks with trade counts; exact formulas for ratios/effort not given.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL — no defaults; some formulas missing.
- Media described: none.

### Deep Trades - Deepchart
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-trades-deepchart — DeepChart — Updated Oct 21, 2026.
- What it does: real-time markers for large aggressive market orders, plus the passive liquidity on the other side; successor to the older "Big Trades" indicator (which only marked where large trades happened).
- Markers: `Hollow Circle` (large trade built from many small quantities); `Filled Circle` (large trade with big individual quantities); `Square` (execution against a big resting passive order); `Diamond` (large aggressive trade into a large resting passive order — "most significant").
- Settings:
  - Data: `Chart Area — Horizontal / Vertical + panel number`; `Days to Load`; `Filter Mode — Manual (Manual Filter = minimum size) / Automatic (uses Big Trades Analysis + Automatic Intensity)`; `Automatic Intensity — Low / Medium / Strong`.
  - Plot: `Standard Dev.` (marker size scaling; "default recommended"); `Minimum Opacity`; `Maximum Opacity`; colours `Ask`, `Ask Color Battle`, `Bid`, `Bid Color Battle` (Battle colours = Diamond markers).
  - Marker: `Minimum Size`; `Maximum Size`.
  - Alerts: `Enable Alert Sound`; `Bid Alert` sound; `Ask Alert` sound.
- Display and interactions: bubbles on the price chart. Tools: Options → Tools → Big Trades Analysis (threshold algorithm from price behaviour/volatility; run weekly/monthly after setting Filter Mode Automatic and saving; reload/restart chart if nothing shows). Existing users: Options >> Database >> Settings >> Migrate / Compress (10–15 min) before use.
- Calculation / data requirements: "Deep Trades requires MBO data." Works with Rithmic Level 1 or Level 2 and dxFeed Level 2; dxFeed Level 1 NOT supported; for dxFeed set DOM Type = MBO in Feed Settings. "Historical MBO data cannot be backfilled from the provider" — DeepCharts records MBO locally while running, so history exists only for periods already collected.
- Availability status: CONFIRMED CURRENT (help center; features and pricing pages).
- Documentation sufficiency: SUFFICIENT for behaviour and data requirements; no numeric defaults.
- Media described: none.

### Deep V-Tracker
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-v-tracker — DeepChart — Updated Oct 21, 2026.
- What it does: order-flow indicator with two modules — Patterns (trading-speed/candle anomalies) and Absorption & Pressure (horizontal zones).
- Settings:
  - Patterns: types `Acceleration` (filled cyan box over part/all of body; surge in order flow), `Slowdown` (deceleration), `Exhaustion` (aggressors run out); `Pattern Mode — Strong / Medium / Weak`; colour per pattern. Article recommends enabling only Acceleration for a clean chart.
  - Absorption & Pressure: `Intensity — Strong / Medium / Weak`; `Level Mode — Conservative / Medium / Aggressive`; `Control/Extreme line width`; `Bid / Ask line colors` (purple = bid/seller, green = ask/buyer); `label text size`; `number of bars` (line length); `Extend Far Right` (to price scale).
  - Labels: `P` (pressure; dashed = strong buying, solid = strong selling), `A` (absorption), `PC`/`PE` (Pressure Control / Pressure Extreme = invalidation), `AC`/`AE` (Absorption Control / Extreme). Close beyond an Extreme invalidates the zone.
- Display and interactions: boxes and horizontal lines; alerts for any pattern/absorption/pressure event via Options → Settings → Add Alert, listed in the Deep V-Tracker list.
- Calculation / data requirements: not stated.
- Availability status: CONFIRMED CURRENT (help center; features and pricing pages).
- Documentation sufficiency: PARTIAL — no defaults, no data requirements, no calculation detail.
- Media described: none.

### Deep Wall
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-wall — DeepChart — Updated Oct 21, 2026.
- What it does: for ES charts only; detects passive order walls that absorb aggressive orders and cause rejection at key levels (iceberg detection). Fires rarely, mostly in low-liquidity periods such as the London session, a few times per week or month.
- Settings: none listed beyond `Alert Sound` (add under Options → Settings → Add Alert) and `Message Popup` per event. Page mentions "recommended general settings" without stating them.
- Display and interactions: event markers + alerts; details absent.
- Calculation / data requirements: not stated (iceberg detection implies MBO/order-level data, but unverified).
- Availability status: CONFIRMED CURRENT (help-center article; not named on features/pricing pages).
- Documentation sufficiency: INSUFFICIENT — no settings, no display description, no data requirement.
- Media described: none.

### Deep-M Effort (NQ)
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-m-effort-(nq) — DeepChart ("Deep NQ Effort (by Fabervaale)" on pricing) — Updated Oct 21, 2026.
- What it does: proprietary, pre-optimised zone indicator for NQ on a 40 Range chart; purple zones = path of least resistance down, green = up; includes a tuned moving average for confluence. Core logic not user-modifiable.
- Settings: General (visual only) `Bid Color`, `Ask Color`, `Opacity`, `Line Width`. Subgraph (MA): `Color` (above), `2 Color` (below), `Auto Color — None / Slope`, `Line Style — Solid / Dashed`, `Line Width`, `Short Name`. Labels: `Name Label`, `Value Label`, `Name Background`, `Value Background`, `Chart Color for Marker`. Alerts: `Enable Alert Sound`, `Alert Sound` (preview), `Enable Message`, `Alert Message` — fire on a change of directional bias.
- Display and interactions: zones + MA on price chart, labels on price scale, sound/popup alerts.
- Calculation / data requirements: "path of least resistance in the order book" implies depth data; not stated. Designed for NQ + 40 Range only.
- Availability status: CONFIRMED CURRENT (help center, features page "Deep-M Effort", pricing).
- Documentation sufficiency: PARTIAL — visual settings only by design; logic and data undocumented.
- Media described: none.

### Deep-M IVB
- Source / Product / Dates: https://www.deepcharts.com/helpcenter/article/deep-m-ivb — DeepChart (features page marks "Deep-M IVB NEW") — Updated Oct 21, 2026.
- What it does: Opening Range Breakout system: plots the RTH opening-range High/Mid/Low, then statistically derived projection, protection and exit levels, reaction zones and a daily-bias summary.
- Settings: `RTH Opening Range (Min) — common 15 / 30 (team recommended) / 60`; `Enable Protection` (protection and exit levels after range break); `Enable Zones` (reaction zones during breakout). Range plot: High/Mid/Low colours, `Line Width`, `Line Style (solid, dashed, …)`. Summary panel (top-left): colours for `Neutral`, `Positive`, `Negative`. Projections colours: `Protection Color` (highest-probability target), `Average Color` (Ext. Avg, second), `Projection Color` (Ext. Std-1, third). Zones: `Support` colour, `Resistance` colour, `Opacity`, `Bar Extension` (candles forward, e.g. 10), `Line Width`.
- Display and interactions: lines, zones, summary panel. No alerts or right-click documented.
- Calculation / data requirements: "uses historical data" for probabilities; nothing further.
- Availability status: CONFIRMED CURRENT.
- Documentation sufficiency: PARTIAL — no defaults, no statistical method, no history requirement.
- Media described: none.

## Part 2 — Platform workflows

### Category index: General (https://www.deepcharts.com/helpcenter/general) — "basic settings and a platform overview"
- Chart Window — https://www.deepcharts.com/helpcenter/article/chart-window (fetched)
- Database Optimization – DeepCharts — https://www.deepcharts.com/helpcenter/article/database-optimization-deepcharts (fetched)
- How to Setup DeepCharts Trade Copier — https://www.deepcharts.com/helpcenter/article/how-to-setup-deepcharts-trade-copier (listed only; execution feature)
- Open a New Price Chart — https://www.deepcharts.com/helpcenter/article/open-a-new-price-chart (fetched)
- Price Settings — https://www.deepcharts.com/helpcenter/article/price-settings (fetched)
- Risk Manager — https://www.deepcharts.com/helpcenter/article/risk-manager (fetched)

### Category index: How To (https://www.deepcharts.com/helpcenter/how-to) — "Step-by-step guides and tutorials"
- Buying Data Feed — https://www.deepcharts.com/helpcenter/article/buying-data-feed (fetched)
- Connecting to Data Feed — https://www.deepcharts.com/helpcenter/article/data-feed-setting (fetched)
- Connecting to Historical Data (End of Day Data) — https://www.deepcharts.com/helpcenter/article/end-of-day-data (fetched)
- How to Configure Keyboard Shortcuts — https://www.deepcharts.com/helpcenter/article/configure-keyboard-shortcuts (fetched)
- How to Connect Interactive Brokers (IB) with DeepChart — https://www.deepcharts.com/helpcenter/article/interactive-brokers (listed only; broker connection via TWS API)
- How to Customize Language, Theme and Notification Sounds — https://www.deepcharts.com/helpcenter/article/how-to-customize-language (fetched)
- How to Delete Market Data from DeepCharts (Software Method) — https://www.deepcharts.com/helpcenter/article/how-to-delete-market-data (fetched)
- How to Delete Market Data from DeepCharts Database Folders (Manual Method) — https://www.deepcharts.com/helpcenter/article/how-to-delete-market-data-from-deepcharts-database-folders-(manual-method) (fetched)
- Installation and First Configuration — https://www.deepcharts.com/helpcenter/article/installation-and-first-configuration (fetched)
- Replay Data — https://www.deepcharts.com/helpcenter/article/replay-data (fetched)
- Symbol Rollover (Change Contract Month Code) — https://www.deepcharts.com/helpcenter/article/symbol-rollover (fetched)
- Templates and Workspaces (Orderflow Version) — https://www.deepcharts.com/helpcenter/article/orderflow-templates-and-workspaces-deepchart (fetched)
- Trading Accounts / Simulation — https://www.deepcharts.com/helpcenter/article/trading-accounts-simulation (fetched)

### Category index: Common Issues (https://www.deepcharts.com/helpcenter/common-issues) — "Quick fixes for frequent technical problems" (23)
- App Crashes When Saving Data Feed in Feed Settings — https://www.deepcharts.com/helpcenter/article/app-crashes-when-saving
- Application Control Policy — https://www.deepcharts.com/helpcenter/article/application-control-policy
- Basic Requirements / Installation Problem — https://www.deepcharts.com/helpcenter/article/basic-requirements-installation-problem (fetched)
- Chart Zoom In and Out Not Working — https://www.deepcharts.com/helpcenter/article/chart-zoom
- Connection Failed: dxfeed.myfundedfutures.com failed: You need to sign the datafeed — https://www.deepcharts.com/helpcenter/article/you-need-to-sign-the-datafeed
- Connection Failed: Please log in using R | Trader or R | Trader Pro and sign the agreements — https://www.deepcharts.com/helpcenter/article/connection-failed-please-log-in-using
- Connection failed: Please make sure you entered the username and password correctly. — https://www.deepcharts.com/helpcenter/article/connection-failed-please-make-sure-you-entered
- Connection Failed: The system cannot find the file specified — https://www.deepcharts.com/helpcenter/article/system-cannot-find (Volumetrica Bridge)
- Connection Failed: Unable to Establish Connection — https://www.deepcharts.com/helpcenter/article/connection-failed-unable-to-establish-connection
- Connection Failed: Unable to load DLL 'DXFeed_64.dll' (Exception from HRESULT: 0x8007007E) — https://www.deepcharts.com/helpcenter/article/unable-to-load
- Connection Failed: 'Bad Server' — https://www.deepcharts.com/helpcenter/article/connection-failed-bad-server
- Connection Lost When Opening a Chart — https://www.deepcharts.com/helpcenter/article/connection-lost-when-opening-a-chart
- Database Problems — https://www.deepcharts.com/helpcenter/article/database-problems (fetched)
- Diagnostic Report – DeepCharts — https://www.deepcharts.com/helpcenter/article/diagnostic-report-deepcharts (fetched)
- Error: Could not find a part of the path C:\Users\...\AppData\Local\Deepchart\Database\.. — https://www.deepcharts.com/helpcenter/article/error-could-not-find
- Error: Dxfeed: DATA_ACCESS_SUSPENDED — https://www.deepcharts.com/helpcenter/article/error-dxfeed-data-access-suspended
- Error: Rithmic — Expert Not Attached — https://www.deepcharts.com/helpcenter/article/rithmic-expert-not-attached
- Gaps in Price on Charts — https://www.deepcharts.com/helpcenter/article/gaps-in-price (fetched)
- Installation Setup Failed — https://www.deepcharts.com/helpcenter/article/installation-setup-failed
- License Issues — https://www.deepcharts.com/helpcenter/article/license-issues
- Live Feed Connected but Price Chart Is Not Moving — https://www.deepcharts.com/helpcenter/article/live-feed-connected-but-price-chart-is-not-moving
- Rectangle Drawing Tool Not Working — https://www.deepcharts.com/helpcenter/article/rectangle-drawing-tool
- Symbol Subscription Issue — https://www.deepcharts.com/helpcenter/article/symbol-subscription-issue

### Category index: Connection (https://www.deepcharts.com/helpcenter/connection) — "How to connect data feeds" (8, listed only)
- Connecting Rithmic Using RTrader Pro Plugin — https://www.deepcharts.com/helpcenter/article/connecting-rithmic-using-rtrader-pro-plugin
- DeepCharts Competition – How to Join & Connect — https://www.deepcharts.com/helpcenter/article/deepcharts-competition-how-to-join-connect
- How to Connect CQG Credentials to DeepChart — https://www.deepcharts.com/helpcenter/article/cqg-connection-guid
- How to Connect DeepCharts dxFeed Datafeed — https://www.deepcharts.com/helpcenter/article/how-to-connect-deepcharts-dxfeed-datafeed
- How to Connect DeepCharts Rithmic Datafeed — https://www.deepcharts.com/helpcenter/article/how-to-connect-deepcharts-rithmic-datafeed
- How to Connect Your dxFeed Prop Firm Account to DeepChart — https://www.deepcharts.com/helpcenter/article/dxfeed-prop-firm-connection-guide
- How to Connect Your Real Broker Rithmic Account to DeepChart — https://www.deepcharts.com/helpcenter/article/rithmic-real-broker-connection-guid
- How to Connect Your Rithmic Prop Firm Account to DeepChart — https://www.deepcharts.com/helpcenter/article/how-to-connect-your-prop-firm-rithmic-account-to-deepchart

### Category index: Trading (https://www.deepcharts.com/helpcenter/trading) — "Execute trades and manage orders" (5; execution feature set on record)
- OCO (Order-Cancel-Order) Strategies — https://www.deepcharts.com/helpcenter/article/order-cancel-order
- Orders Window — https://www.deepcharts.com/helpcenter/article/orders-window (active orders, positions, execution history)
- Performance Analysis — https://www.deepcharts.com/helpcenter/article/performance-analysis (fetched, see below)
- Portfolio (Wallet) — https://www.deepcharts.com/helpcenter/article/portfolio (assets and real-time balance across sub-accounts)
- Trading from the Chart — https://www.deepcharts.com/helpcenter/article/trading-from-the-chart (chart trading panel)

### Templates and Workspaces (Orderflow Version)
- Source: https://www.deepcharts.com/helpcenter/article/orderflow-templates-and-workspaces-deepchart — Updated Oct 21, 2026.
- What it does: ready-made Orderflow (OF) chart templates and multi-chart workspaces shipped in a Shared cloud folder; available on all plans (Pro, Advanced, Orderflow Version). Seven colour themes: DeepVision (Purple & Green), Apollo (Orange), Classic Green, Neptune (Blue), Mars (Red), SMC, Classic Blue (colours only; logic identical).
- Symbol-specific presets: tick grouping NQ 4 ticks manual (1 row = 1 point), GC 3 ticks manual ($0.30/row), ES 1 tick automatic. BigTrades filter 5m: NQ 80 contracts / bubble 35–50; GC 60 / 15–30; ES 170 / 6–11. 1m: NQ 60 / 25–35; GC 40 / 13–20; ES 150 / 1.20–6 ("standardized starting point").
- Templates: Smart Essential (5m: BigTrades, Volume, Volume Profile); Simple Orderflow (1m: B/A footprint, Imbalance Tracker, DeepStats, CVD, Important Levels); Advanced Orderflow (1m: B/A + Delta footprint, BigTrades, DeepStats, Deep Delta, Deep Profile, VWAP, Important Levels, Speed of Tape); Ultra Delta (1m: Delta footprint, CVD, DeepDelta); Dynamic Flow (1m: VWAP Std, CVD, BigTrades); Long Term Flow (1d: Weekly Profiles, VWAP); SMC Boosted (5m: Profile, BigTrades, Imbalance Tracker, FVG, SMT Divergence, Important Levels); Market Profiling (ETH+RTH TPO, ETH+RTH Volume Profile, Composite Profile); Deep Triple Print (Range chart: Delta, Bid/Ask, Volume per row; range NQ 40 = 10 pts, GC 25 = $2.50, ES 12 = 3 pts).
- Workspaces: Bias, Timing and DOM (Market Profile, Dynamic Flow, Advanced Orderflow, Advanced DOM); DOMination (four DOMs ES, GC, NQ, CL); Orderflow Essentials (Smart Essential + Simple Orderflow); Volumetric, Bias and Timing (Market Profiling, Dynamic Flow, Advanced Orderflow, no DOM).
- Workflow: template — right-click chart → Template → Load → Shared → OF Version folder → template → theme subfolder → variant. Workspace — click workspace name top-right of toolbar → Open → Shared → cloud/OF VERSION → workspace → theme (e.g. Dark > Classic Blue) → symbol file.
- Limits/requirements: none stated. Availability: CONFIRMED CURRENT. Sufficiency: SUFFICIENT for the feature; indicator parameters inside templates not enumerated. Media: none.

### Database Optimization – DeepCharts
- Source: https://www.deepcharts.com/helpcenter/article/database-optimization-deepcharts — Updated Oct 21, 2026.
- What it does: built-in Migrate / Compress utility at Options >> Database >> Settings >> Migrate / Compress. Pre-steps: close workspace ("Untitled" dropdown), disconnect all feeds. Steps: select Migrate / Compress → Yes → OK → wait (several minutes; run after session or at weekends; keep power on). Claimed: up to 90% database size reduction, faster startup, less storage, better VM (Parallels on Mac) performance.
- Limits: no size, retention or history figures. Availability: CONFIRMED CURRENT. Sufficiency: PARTIAL (no options/limits). Media: none.

### Connecting to Historical Data (End of Day Data)
- Source: https://www.deepcharts.com/helpcenter/article/end-of-day-data — Updated Oct 21, 2026.
- Workflow: Select connection > Feed Settings → Add Connection → name profile, Feed Source = `Historical` → Save → Options > Symbol Manage → right-click Data Feed column of the exchange → pick the profile (or Add exchange and set feed) → open a new chart.
- Limits/provider: no history length, provider, instrument coverage or data-type statement. Availability: CONFIRMED CURRENT. Sufficiency: INSUFFICIENT for parity (no scope of the EOD source). Media: none.

### Basic Requirements / Installation Problem
- Source: https://www.deepcharts.com/helpcenter/article/basic-requirements-installation-problem — Updated Oct 21, 2026.
- Content: "Basic System Requirements" heading is EMPTY. Troubleshooting: fresh install with antivirus disabled (Windows Defender only); .NET Framework 4.8 or later; enough free space on C:; latest version (shown next to the download button).
- Requirements: Windows implied (.NET Framework 4.8; Mac via Parallels per pricing and database pages). Sufficiency: INSUFFICIENT (no OS/CPU/RAM/GPU/disk figures). Media: none.

### Risk Manager (Portfolio Risk Manager)
- Source: https://www.deepcharts.com/helpcenter/article/risk-manager — Updated Oct 21, 2026.
- What it does: client-side money/risk manager (does not run when the platform is closed). One card per connection (SIM, Rithmic, Dxfeed) with Daily Profit and Open Profit; connection `Pause` (1, 10, 30, 60 minutes or entire session; countdown) and `Close` (flatten all); per account Balance, Daily PnL, Open PnL, `Eye` (detail), `Pause`, `Close`.
- Settings: `Enable money manager`; `Symbol – Exclude Not Listed` + `Add Symbol` allow-list; `Daily Loss Limit` (enable, value, $ or %); `Daily Profit Limit` (enable, value, unit, `Include Open Position`); `Trailing Stop / Daily Trailing Drawdown` (enable, value, unit, open-position component; actions `Daily Pause` / `Time Pause` / `Flat`); `Portfolio Loss/Profit Limits` (combined positions, e.g. ES+NQ); `Position Loss/Profit Limits` (per trade; breach flattens); `Trading Hours` begin/end in EST; `Inhibit Changes Until Next Session`.
- Lockout: status shown with countdown; resets on CME/EST time; locked accounts auto-unlock 18:00 EST; early unlock only via DeepCharts Support backend. Sufficiency: SUFFICIENT (no defaults). Media: none.

### Diagnostic Report – DeepCharts
- Source: https://www.deepcharts.com/helpcenter/article/diagnostic-report-deepcharts — Updated Oct 21, 2026.
- Workflow: RAM indicator top-right of toolbar (total system % and [DeepCharts %]). `?` icon → Contact Support → "I have a problem or delay with the platform" → Diagnostic window: DeepCharts version, OS, CPU name/usage, total/used memory, IPv4/IPv6 connectivity, ping to EU and US servers, download speeds (Global, EU, US) → "Click Here to Confirm" (no credentials collected) → Contact Support and Send Information.
- Logs: Documents\DeepCharts\Logs (OneDrive may change the path); types General, Trade Copier, Trading, Various; files named by date (e.g. trading_2026-06-22). Sufficiency: SUFFICIENT. Media: none.

### Chart Window
- Source: https://www.deepcharts.com/helpcenter/article/chart-window — Updated Oct 21, 2026.
- Chart management: `Compact View` (charts as tabs; Options > Settings > General > Chart > Chart Tabs > Compact Mode; + Add Chart; right-click tab to configure) or `Group Mode` (Compact off; Add Chart in group panel; arrow icon pops chart into own window; X removes).
- Screenshot system: camera icon top-left; `Screenshot Mode — Auto Save / Save Dialog / Copy / Copy and Auto Save` (Options > Settings > General > Various).
- Indicators: bar-graph icon → current indicators (bin = remove, eye = hide, gear = settings); `Chart Area` placement with draggable divider; full Indicator List (+ add, − remove, gear settings, drag three-line handle to reorder).
- Indicator toolbar presets (lower-left): OF-VP (Order Flow Volume Profile), OF-B/A (Order Flow Bid/Ask), D-VP (Daily Volume Profile), D-DP (Daily Delta Profile), D-VL (undescribed), W-VP, W-DP, C-VP (Composite Volume Profile).
- Navigation: x-axis wheel/drag, right-click → Auto Scroll, double-click or play button (bottom-right) to latest bar; y-axis right-click settings + Auto Scroll, drag to move/resize range.
- Annotations/drawings: Pointer (default), Scope (crosshair), Global Viewfinder (crosshair across all charts of the same instrument in the workspace), Hand, Zoom Range, Zoom Out, Crosshair Window (per-bar H/L/O/C, summation volume, summation trades). Drawing objects: Horizontal Line, Vertical Line, Horizontal Radius, Line, Parallel Lines, Rectangle, Text, Price Retracement (Fibonacci), Price Projection (Fibonacci), Price Fan, Volume Profile, Buy Calculator, Sell Calculator. Properties via right-click > Property or double-click; `Tool Config` saved annotation configurations; `Alert` (listed, undescribed); `Drawing Tools From Other Chart`; `Import/Export Annotation` (file); `Rebuild Chart`; `Template` (load/save); `Properties` (background, size, name).
- Limits: none. Sufficiency: PARTIAL (no shortcuts, defaults beyond Pointer; D-VL and Alert undescribed). Media: "See Image" references without alt text.

### Open a New Price Chart
- Source: https://www.deepcharts.com/helpcenter/article/open-a-new-price-chart — Updated Oct 21, 2026.
- Workflow: be connected to a feed or to replay tick data → New > Price Chart → select exchange → window builds data (wait a few seconds). No symbol/chart-type/timeframe options. Sufficiency: INSUFFICIENT (thin). Media: one result image, undescribed.

### Price Settings
- Source: https://www.deepcharts.com/helpcenter/article/price-settings — Updated Oct 21, 2026. Opened via the two-candle icon top-left of the chart.
- General: `Days to Load`; `Param Type — Minute / Second / Daily / Weekly / Monthly / Vol Bars (Target + Reverse) / Range (ticks H–L) / Volume (max volume per bar) / Trades (max trades per bar) / Renko (ticks from previous body) / Point & Figure (box size + reversal) / Delta (absolute delta per bar)`; `Param 1` (page text erroneously duplicates Days to Load); `Param 2` (second parameter for Vol Bars and P&F); `Based-on-minutes-data` (charts default to tick data incl. bid/ask classification for delta; enable minute database for long-history analysis); `Continuous contract (futures) — None / Date / Volume / Adjusted Date / Adjusted Volume` (adjusted versions shift history for contango/backwardation); `Exclude auction (tick data)` (drop opening/closing auctions, stocks).
- Volume/Delta: `% max width based volume`; `Color based on delta`.
- Price Line: `Enabled / Line Color / Line Style / Line Width / Extend line to left`. Countdown: `Enabled / Text Size / Text Color / Back Color` (draggable). % Var: `Enabled / Text Size / Positive Text Color / Negative Text Color / BackColor` (change vs previous session close). Line Start Day: `Enabled / Line Color / Line Style / Line Width`. Custom Time Session (exchange time zone): `Enabled / Initial Time / End Time` (e.g. 09:30-16:00 for CME cash session).
- Subgraphs: candle style `Line / Candlestick / OHLC / Hidden / Candlebody`; Value Label for current price marker. Template save/load from Price Settings or right-click > Template; Properties (background, size, name).
- Limits: Days to Load max not stated. Sufficiency: PARTIAL (no defaults, no tick-grouping/price-scale/grid settings). Media: referenced, undescribed.

### Replay Data
- Source: https://www.deepcharts.com/helpcenter/article/replay-data — Updated Oct 21, 2026.
- Workflow: disconnect feed and close charts → Options → Replay Tick Data → Replay Manage: Select Symbols (exchange), set date and time (calendar or manual) → Set → keep Replay Manage open, New > Price chart for that exchange → Play → speed via scroll or preset speeds.
- Documented scope: "Replay Tick Data" (tick-level). NOT stated: pause/step controls, multi-symbol replay, DOM/MBO replay, how far back replay reaches, whether data must be locally recorded. (Features page claims the backtester "replays orders at tick level" with "no limits"; Deep Trades article states MBO history exists only when recorded locally.) Sufficiency: INSUFFICIENT for limits. Media: none.

### How to Configure Keyboard Shortcuts
- Source: https://www.deepcharts.com/helpcenter/article/configure-keyboard-shortcuts — Updated Oct 21, 2026.
- Options → Settings → Shortcuts column. Categories `General`, `Chart`; shortcut types `Action`, `Control`, `Drawing and Annotation`, `Scroll`, `Trading`; Shortcut Description column; buttons `Delete`, `Register` (record combination) → Save Settings. "Window Shortcuts" heading is empty. No default keys listed. Sufficiency: PARTIAL. Media: none.

### How to Customize Language, Theme and Notification Sounds
- Source: https://www.deepcharts.com/helpcenter/article/how-to-customize-language — Updated Oct 21, 2026.
- Options → Settings → General: languages English, Italian, Spanish, German, Chinese; themes Dark, Dark (Standard), Blue, Light, Light (Standard), Purple; alert sounds Female (Emily), Female (Daniela), Male, Warzone; time zone setting mentioned. Sufficiency: SUFFICIENT. Media: none.

### How to Delete Market Data from DeepCharts (Software Method)
- Source: https://www.deepcharts.com/helpcenter/article/how-to-delete-market-data — Updated Oct 21, 2026.
- Use when chart not updating, gaps/wrong prices, frozen chart with feed connected, minor corruption. Steps: close charts/workspaces → disconnect feeds → (menu path missing from page; Database Problems article names it Options → Delete Data) → Select Symbol → dates 2–3 days before today → Delete → reopen chart; platform re-downloads. Does not delete the whole database. Sufficiency: PARTIAL (menu path blank). Media: none.

### How to Delete Market Data from DeepCharts Database Folders (Manual Method)
- Source: https://www.deepcharts.com/helpcenter/article/how-to-delete-market-data-from-deepcharts-database-folders-(manual-method) — Updated Oct 21, 2026.
- Copy database folder path from settings (Database Problems article: Options → Settings → Various → "Database Folder"; error article names C:\Users\...\AppData\Local\Deepchart\Database\) → in File Explorer delete only the affected symbol's folder → restart → folder recreated and data re-downloaded. Layout of tick/bar/MBO subfolders not described. Sufficiency: PARTIAL. Media: none.

### Installation and First Configuration
- Source: https://www.deepcharts.com/helpcenter/article/installation-and-first-configuration — Updated Oct 21, 2026.
- my.deepcharts.com → download installer zip → extract → antivirus off, check minimum requirements (not listed) → run installer → accept terms → Install → reboot if prompted → first run: registered email + license key → create connection (name, data source, username/password, markets to link) → Save → indicator turns green → New Chart / New Graph. Sufficiency: PARTIAL (no requirements). Media: none.

### Symbol Rollover (Change Contract Month Code)
- Source: https://www.deepcharts.com/helpcenter/article/symbol-rollover — Updated Oct 21, 2026.
- Close chart, disconnect feed → Options > Symbol Rollover → Manage Rollover → select symbol → Perform Rollover. (Continuous-contract modes live in Price Settings.) Sufficiency: INSUFFICIENT (no detail on history merge/adjustment). Media: none.

### Buying Data Feed / Getting Credential
- Source: https://www.deepcharts.com/helpcenter/article/buying-data-feed — Updated Oct 21, 2026.
- my.deepcharts.com → Data Feed → add subscription → select feed → pay by card → confirmation → sign contract → non-professional status → username/password shown in Data Feed. No products, providers or prices named. Sufficiency: INSUFFICIENT for feed inventory. Media: one redacted screenshot.

### Connecting to Data Feed / Data Feed Setting
- Source: https://www.deepcharts.com/helpcenter/article/data-feed-setting — Updated Oct 21, 2026.
- Feed Settings → name profile, Feed Source = purchased feed, credentials, server = "Deepchart account" → Save → connect, indicator green → disconnect → Options > Symbol Manager: right-click exchange row in Data Feed column → set profile → Set (or Add exchange) → reconnect → open chart. Feed Source list, DOM Type (MBO/MBP — referenced only in Deep Trades), auto-connect and history download not covered. Sufficiency: PARTIAL. Media: image referenced.

### Trading Accounts / Simulation
- Source: https://www.deepcharts.com/helpcenter/article/trading-accounts-simulation — Updated Oct 21, 2026.
- Options > Settings > Sim Account → Add (Name, Balance) / bin to delete → Save Settings; Trade Panel: Broker = SIM, pick account. Broker: buy feed (DxFeed, Rithmic examples) → feed profile → Symbol Manage → connect → chart → Trading Panel → Broker + Account. Commissions, fill logic, reset not covered. Sufficiency: PARTIAL. Media: none.

### Performance Analysis (Trading category; recorded for the backtest/statistics feature set)
- Source: https://www.deepcharts.com/helpcenter/article/performance-analysis — Updated Oct 21, 2026.
- Trading menu → Strategy Report → Broker, Account → date range and symbols → Generate Report. Sections: Strategy Performance (balance, P&L, trade count, commissions if enabled, drawdown, run-up, % winners; split Long/Short/All Executes); Trade List (entry/exit time and price, quantity, profit, drawdown, run-up per trade); Symbol Performance; Chart (equity curve, drawdown, individual trades); Time Analysis (by hour, day, month, year). Export options not described. Sufficiency: SUFFICIENT.

### Database Problems (Common Issues)
- Source: https://www.deepcharts.com/helpcenter/article/database-problems — Updated Oct 21, 2026.
- Delete Data (Options → Delete Data: date ≥ 15 days before the error recommended, select tick and minute data, symbols → Delete → restart after 30 s); Remove Database Folder (Options → Settings → Various → "Database Folder" path); Manage Symbols data-feed mapping fix; Visual C++ redistributable for connection failures. Confirms two local stores: tick data and minute data. Sufficiency: SUFFICIENT for the workflow; no retention/size numbers.

### Gaps in Price on Charts (Common Issues)
- Source: https://www.deepcharts.com/helpcenter/article/gaps-in-price — Updated Oct 21, 2026.
- Causes: corrupted local data (delete symbol folder via Database Folder Path under General Settings > Various; restart; fresh download), real market gaps, wrong contract expiry. No statement on backfill depth or MBO backfill. Sufficiency: PARTIAL.

### Features page: https://www.deepcharts.com/features/deepchart
- Hero "Institutional-grade Trading Platform" / "Candlesticks, how you always wished you could see them". Proprietary models ("Championship Grade"): Deep-M Effort, Deep-M IVB (NEW), Deep Trades, Deep V-Tracker, Deep Pattern Builder, Deep Swing Profile. Toolkit ("X-Ray Chart"): Deep Prints, Deep Trades, Volume, DOM, Deep Replay, Execution. Footprint ("Deep Print"): Classic Footprint, Orderflow Profile, Delta Profile, Big Trades. Why Deepchart: granular tick-level backtester/replay ("no limits" claimed), Volume Profile and Market Profile, Imbalance Tracker, Speed of Tape (incl. HFT activity), VWAP (daily/weekly/monthly/custom, manual or automatic), DOM scalping (0.25-second refresh, trading terminal, spoofing and HFT detection). Delta: Deep Delta, Cumulative Delta, Delta Profiles, Chart CVD. No history/replay numbers, indicator counts, OS, broker or feed specifics; no FAQ/testimonials.

## Part 3 — Pricing and data feeds

Source: https://www.deepcharts.com/pricing/deepchart (fetched twice; same digest). Prices in USD.
- Plan 1 (card name not cleanly rendered; tagline "All essential Volume & Orderflow tools"; the Templates article calls the base tier "Orderflow Version"): $45/month, $540 billed yearly.
- Plan 2 "Full"/"Advanced" (tagline "Proprietary indicators and Premium Live Sessions"; "Includes Deep Trader Program"): $69/month, $828 billed yearly.
- Plan 3 "Pro" (tagline "Real Gamma, GEX levels and option flow data"): $125/month, $1,500 billed yearly; note "Windows, or Mac via Parallels".
- Duration selector shows 1, 3, 6, 12 months but no prices for 3/6-month terms; yearly = 12× monthly (no annual discount visible). No lifetime price.
- Feature bullets as rendered (identical on all three cards in the fetched text — the live page likely differentiates them with markers that did not survive extraction; UNVERIFIED which tier gets which): Premium — DeepGamma Institutional, DeepGamma Prime, DeepGamma Chain, Deep NQ Effort (by Fabervaale), Deep Trades, Deep V-Tracker, Pattern Builder & Auto-Backtester, DeepDom (3 Months Trial for new users). General — Big Trades (multi-year historical data), All Orderflow Indicators, Deep Replay, Advanced DOM, Demo Trading, Portfolio Risk Manager, Trade Copier (BETA), Deep Templates, 24/7 Support. Bonus — Access to Deeptrader Cup.
- Trial: only "DeepDom 3 Months Trial" for new users; no platform free trial, refund or coupon text on the page. Page banner: "-25% to DeepGamma web offers" flash sale (countdown at zero), free e-book.
- Other products named without prices: Gamma Volume Profile, GEX Heatmap, GEX Profile, Gamma Bands, Big Option Trades, Total and Net Option Flow; education (weekly live session, Weekly Fabervaale Levels, Deep Trader Program, Orderflow Mastery Course, Discord).
- Data feeds per pricing page: real-time feed by separate subscription through dxFeed, Rithmic, CQG "and others"; free 15-minute delayed feed powered by dxFeed included.
- History / replay length: NOT stated anywhere fetched except "Big Trades (multi-year historical data)" and the features page "no limits" replay claim; Deep Trades states MBO history is only what the local install recorded.
- Data feeds page https://www.deepcharts.com/datafeeds: "Supported Datafeeds, Brokers" heading only — the provider list is rendered client-side and was EMPTY in both fetches. Feed facts recoverable from other fetched pages: Rithmic Level 1 and Level 2 (both carry MBO for Deep Trades), R|Trader Pro plug-in connection, Rithmic prop-firm and real-broker accounts; dxFeed Level 1 (no MBO) and Level 2 (MBO when DOM Type = MBO), dxFeed prop-firm accounts (e.g. dxfeed.myfundedfutures.com); CQG credentials; Interactive Brokers via TWS API; a "Volumetrica Bridge" component (connection error article); Historical (EOD) feed source; "Deepchart account" server option.

## Coverage
- Pages fetched successfully: 43 of 43 requested URLs returned content, but 2 were materially thin: https://www.deepcharts.com/datafeeds (client-rendered list empty, two attempts) and https://www.deepcharts.com/helpcenter/article/basic-requirements-installation-problem (requirements section empty on the site itself). Pricing tier differentiation could not be resolved from the text (feature markers lost in extraction). Fetched: deepindicators index; 12 Deep Indicator articles (Deep Print and Pattern Builder fetched twice with targeted prompts, Deep Delta and Deep Wall twice); features/deepchart; pricing/deepchart (×2); datafeeds (×2); 5 category indexes; orderflow-templates, database-optimization, end-of-day-data, basic-requirements, risk-manager, diagnostic-report; chart-window, open-a-new-price-chart, price-settings, replay-data, configure-keyboard-shortcuts, how-to-customize-language, how-to-delete-market-data (software and manual), installation-and-first-configuration, symbol-rollover, buying-data-feed, data-feed-setting, trading-accounts-simulation, performance-analysis, database-problems, gaps-in-price.
- Not explored (seen, not followed): Imbalance Tracker article (referenced by Pattern Builder and Deep Print; not in the Deep Indicators index, URL unknown); input-data-types article linked from Deep Profile Values (URL not captured); How to Setup DeepCharts Trade Copier; Interactive Brokers connection; all 8 Connection-category articles; Trading-category OCO, Orders Window, Portfolio, Trading from the Chart; the 19 unfetched Common Issues articles; https://www.deepcharts.com/features/deepdom, /features/deepgamma, /pricing/deepdom, /pricing/deepgamma-web, /changelog, /blog, /integrations, /e-book, https://my.deepcharts.com/ (login; not visited).
