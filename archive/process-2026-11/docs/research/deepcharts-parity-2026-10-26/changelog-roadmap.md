# DeepCharts — changelog, roadmap, homepage claims
Researched 2026-10-26 via WebFetch of official pages.

**Method and limitation (read first).** All content below came from the WebFetch tool against deepcharts.com. WebFetch runs the page through a summarising model that **declined to reproduce page text verbatim** (it quoted at most short fragments and otherwise paraphrased). Every item was therefore re-requested as an exhaustive, item-by-item list ("feature name — one-sentence description capturing every concrete detail"). The item names, section headings, menu paths, numbers, instruments and tier names are reported as the page states them; the description sentences are close paraphrases, not verbatim quotes, unless shown in quotation marks. Nothing was invented; where a page lacked something, that is recorded. Every page carried a site metadata "published Oct 26, 2026, 2:04 PM UTC" stamp (site-wide rebuild date); the body date of each page is the one used here.

No browser, binary inspection, installation or login was used.

---

## Changelog index
Source: https://www.deepcharts.com/changelog (fetched OK). Four entries, newest first:

| Date (page) | Title | Product / version | Link | Index summary (paraphrase) |
|---|---|---|---|---|
| Aug 13, 2026 | DeepChart v16 Release Notes | DeepChart v16 | https://www.deepcharts.com/changelog/v16 | DeepGamma Suite, shared templates and workspaces, Advanced DOM profiles, theme customization, trading safety improvements, indicator updates |
| Jun 24, 2026 | DeepCharts v15.6 Release Notes | DeepCharts v15.6 | https://www.deepcharts.com/changelog/v15.6 | Order flow analysis, market depth visualization, chart management, performance, several indicators; important notes for users of the new Deep Trades indicator |
| May 18, 2026 | DeepDom Beta Release Notes | DeepDom (Beta), version not stated | https://www.deepcharts.com/changelog/deepdom-beta | Launches DeepDom, a liquidity/order-flow platform built around the Heatmap, combining DOM limit-order data with Time & Sales execution data |
| Feb 8, 2026 | DeepCharts v15 Release Notes | DeepCharts v15 | https://www.deepcharts.com/changelog/v15 | Execution, charting, risk management, indicators, broker connectivity and replay improvements after launch |

No other versions (no v15.1–v15.5, no v16.x point releases, no DeepGamma-specific changelog) are listed on the index.

---

## v16 (August 13, 2026) — every item under its heading
Source: https://www.deepcharts.com/changelog/v16 (fetched OK, page complete, not truncated). Author line: "Deepcharts Team", August 13, 2026. The page does not use New Features / Improvements / Fixes headings; its own sections are below.

### DeepGamma Suite
- **Launch announcement** — Brings real options data into the order-flow software to show Market Maker positioning, gamma exposure and options flow without switching platforms.
- **Data source** — Real CBOE participant data for SPX, displayed in real time on the chart.
- **SPX update rate** — SPX refreshes every **1 minute**, using CBOE advanced data to identify Market Maker positioning.
- **NDX, QQQ, SPY** — Classic options and gamma indicators for these instruments.
- **SPX backtesting** — **9 months** of options backtesting available on SPX.
- **How to open an Option Chart** — Step 1: top menu New. Step 2: click Option Chart. Step 3: "Select Instrument" dialog offers NDX, QQQ, SPX or SPY. Step 4: click Select to open the chart.

### Templates Bar (Option Chart, bottom of chart)
Seven shortcuts; clicking loads the indicator instantly; right-clicking any tab opens its settings.
- **C/P Σ (Call/Put Profile)** — Call and put volume profile across strikes.
- **C/P L (Call/Put Levels)** — Plots key call and put levels on the chart.
- **GAMMA-P (Gamma Profile)** — Gamma volume profile across strikes.
- **GAMMA-E (Gamma Envelopes)** — Plots Zero Gamma, Major Gamma and Minor Gamma levels.
- **OI (RT) (Option Levels)** — Real-time Open Interest levels; source switchable among Open Interest RT, GEX and Market Maker data.
- **GEX-P (GEX Profile)** — Market Maker gamma exposure profile from CBOE data.
- **GEX-H (GEX Heatmap)** — Real-time Market Maker gamma exposure as a heatmap on the chart.
- **Future additions** — More indicators and tools planned; full indicator breakdown in the DeepGamma Help Center.

### Templates and Workspaces
- **Templates: ES, NQ, GC** — Orderflow-version-level templates accessible to all DeepChart users. Path: Templates → Shared → OF Version.
- **Workspaces by tier** — Pro tier: all workspaces (Pro, Advanced, Orderflow). Advanced tier: Advanced and Orderflow workspaces only. Orderflow tier: Orderflow workspaces only; Pro workspaces cannot open because they require DeepGamma. Path: Open → Shared → Pro Version / Advanced Version / OF Version.
- **Option Chart Templates** — Preconfigured option-chart layouts for DeepGamma users. Path: Option Chart → Template → Shared.

### Advanced DOM
- **Multiple indicator profiles** — Several indicators/profiles can run on the Advanced DOM at once.
- **Reordering** — Profiles can be moved up or down to suit the layout.

### Theme
- **Custom app themes** — Fully custom themes, colours applied across all windows and indicators. Location: Options → Settings → Theme.

### Trading
- **Risk Manager Quantity Limit** — Restored to the Risk Manager and extended with checks across pending orders.
- **Stop and Target ALL on all connections** — Previously limited to dxFeed Prop (needed server-side support); now works on all connections, with client-side handling where server support is unavailable. Location: Options → Settings → Trading.
- **Warning** — If unusual behaviour interrupts a session, the platform will not automatically adjust Stop and Target ALL orders; the user must manually update them to match the current position.

### Indicators
- **Session Marker: VWAP** — VWAP added to the indicator.
- **Session Marker: split** — Divided into Session Marker (Multiple) and Session Marker (Single).
- **Session Marker: level extension** — Levels can now be extended.
- **Overlay Timeframe Vertical (new indicator)** — Places a higher timeframe in a vertical chart area to help monitor breakouts on key timeframes.
- **Overlay Timeframe Highlight: candle limit** — The number of visible candles can be capped.
- **Overlay Timeframe Highlight: previous bar values** — Values can be extended from the previous bar.
- **Deep Stats: COT percentage** — COT percentage added.
- **Time Filter** — Added to Auction Gap Tracker, Unfinished Auction and Imbalance Tracker.
- **Automatic line reset** — Those three indicators can reset their lines automatically when the ETH/RTH session starts.
- **Deep Trades: on-chart text** — Can display text directly on the chart.
- **Big Trades and Deep Trades: tooltips** — Both show detailed order information on hover.

### Various
- **Rithmic connectivity** — Improved for the NG symbol.
- **Single-stock futures** — Support and symbols added.

### Final Notes
- Release marks the launch of the DeepGamma Suite, "the first time" real CBOE participant data is brought into the order-flow software; also trading safety, indicator flexibility and overall platform experience improvements; user feedback guides development. Signed Deepcharts Team, August 13, 2026.

---

## v15.6 (June 24, 2026) — every item under its heading
Source: https://www.deepcharts.com/changelog/v15.6 (fetched OK, complete). Author line: "Deepcharts Team, June 24, 2026". Intro: covers order-flow analysis, market-depth visualisation, chart management, performance and several indicators; readers asked to review the notes before using the new Deep Trades indicator. No New Features/Improvements/Fixes headings; sections as on page.

### Chart Management
- **Improved Chart Creation Workflow** — The Add Chart (plus icon) button now creates a new tab that can be changed immediately; right-click the tab and select a chart configuration.
- **Compact Chart Tabs** — Options → Settings → General → Chart → Chart Tabs → Compact Mode.
- **Chart Grouping** — Charts in separate windows can be grouped via a Group button beside Add Chart (example "ES-202609 1 Minute"); grouped charts stay synchronised, can be attached to other chart windows and detached later from the right-click menu.

### DOM
- **Full Depth DOM Support** — The DOM displays the full market depth supplied by the data feed.
- **Number of Levels Show** — DOM Settings → Number of Levels Show: 20 shows 20 levels above and below; higher shows more; unrestricted shows all provider depth.

### Big Trades (formerly Deep Trades)
- **Rename** — The existing Deep Trades indicator is renamed Big Trades; name change only, no functional change.

### Deep Trades (new indicator)
- **Overview** — New MBO (Market By Order)-based indicator giving deeper insight into how large activity is executed, distinct from Big Trades.
- **Open Circle (○)** — Large trade made of multiple smaller trades aggregated together.
- **Filled Circle (●)** — Large trade produced by a single large order.
- **Square (■)** — Large passive order (liquidity resting in the market).
- **Diamond (◆)** — Large aggressive order (liquidity actively hitting the market).
- **Input Data Selection** — No input source needs choosing; classification comes directly from MBO trade information.
- **MBO Data Requirements** — Requires MBO data; supported providers Rithmic and dxFeed.
- **Rithmic users** — Rithmic Level 1 is sufficient.
- **dxFeed users** — Requires a Level 2 subscription and DOM Type set to MBO in Feed Settings; without both, Deep Trades will not function correctly.

### Historical Data Collection
- **Local MBO Storage** — MBO history cannot be downloaded from the provider; DeepCharts stores MBO data locally while running, saves it automatically and makes it available as historical data in future sessions.
- **Collection Limitation** — Historical Deep Trades data exists only if collected in real time beforehand; cannot be backfilled.
- **New installations** — Support this automatically.

### Required Migration for Existing Users
- **Migration requirement** — Existing users must run a database migration before historical Deep Trades data is stored correctly; new users need not.
- **Location** — Options → Database → Settings → Migrate / Compress.
- **Steps** — Open Database Settings → Migrate / Compress → Yes → OK → wait.
- **Duration** — About 10–15 minutes depending on database size.
- **Troubleshooting** — If real-time Deep Trades data is collected but historical records cannot be viewed, this migration is likely needed.

### Deep Print (Order Flow / Bid Ask)
- **Enhanced Zoom Experience** — Zoom out much further with footprint values still readable; text scales smaller automatically.
- **Multi-Column Deep Print Layouts** — Up to **four** footprint views side by side: add multiple Deep Print indicators → each one's settings → Sizing → Multi Column → set column count → assign a unique position → customise independently. Example layouts: Bid x Ask, Delta, Volume and custom footprints at once; maximum 4 columns.

### Database Optimization
- **Migrate / Compress utility** — New maintenance tool at Options → Database → Settings → Migrate / Compress; stated benefits: database size reduction up to **90%**, faster startup, reduced storage, improved performance, better on virtual machines such as Parallels on Mac; recommended periodically.

### On Candle Stats Indicator
- **Candle Duration Display** — Shows each candle's duration in seconds above the candle; Settings → Time(s), bottom-left Subgraph Style → Text; colour/font/text customisable.

### Fair Value Gap Identifier (FVG)
- **Separate Buy and Sell Colors** — Bullish and bearish gaps each get an independent colour.

### NQ Efforts Indicator
- **Alert Support** — Alert notifications, alert sound selection and sound preview from settings.

### Imbalance Tracker Indicator
- **Imbalance Horizontal** — Like Imbalance Diagonal but calculated across price levels horizontally.
- **Delta Percentage Horizontal** — Delta-percentage relationships calculated horizontally across the footprint.

### Trade Copier
- **Performance and Speed Improvements** — Backend optimisations for faster execution, lower latency, improved synchronisation and reliability; no figures given.

### Screenshot System
- **Screenshot Mode setting** — Options → Settings → General → Various → Screenshot Mode.
- **Auto Save** — Saves automatically to the configured screenshot folder.
- **Save Dialog** — Opens a save dialog per screenshot.
- **Copy** — Copies to clipboard (Discord, Telegram, email, documents, social media named).
- **Copy and Auto Save** — Both.
- **Taking screenshots** — Camera icon in the upper-left chart toolbar.

### Important Levels Indicator
- **Time Filtering** — Time-based filtering, e.g. show only opening levels; focus on specific periods; reduce unnecessary level calculations.

### Trading Safety Features
- **Location** — Options → Settings → General.
- **Frequency Limitation – Max Orders Per Second** — Maximum orders per second; exceeding it blocks submission and shows an error notification.
- **Frequency Limitation – Pause Time (Seconds)** — How long order submission stays paused after the limit is exceeded.

### User Experience Improvements
- **New Chart Loading Progress Interface** — Redesigned progress display when opening/building charts or loading historical data.

### Support Improvements
- **Enhanced Contact Support Information** — Contact Support automatically includes PC specification details.

### Summary section
The page's own recap lists 17 items (all covered above). Closing: "Thank you for using DeepCharts", Deepcharts Team, June 24, 2026.

---

## v15 (February 8, 2026) — every item under its heading
Source: https://www.deepcharts.com/changelog/v15 (fetched OK, complete). Author: Antonio Sartorello, February 8, 2026. Intro: first quarter spent gathering user feedback; first of several planned updates; scope = execution, charting, risk management, indicators, broker connectivity, replay.

### Main Features Summary
- **Money management and portfolio interface** — New interface for managing money and viewing portfolios.
- **Profile Chart component** — Dedicated chart for TPO and Volume Profile analysis; TPO also improved as an indicator.
- **Trailing Stop** — New trailing-stop function.
- **Auto Breakeven** — New automatic breakeven function.
- **Automatic Big Trade size analysis** — Automated analysis of large trades by size.
- **Big Trades visual options** — New display settings for big trades.
- **Deep Pattern Builder auto-backtesting** — Patterns built in Deep Pattern Builder can be backtested automatically.
- **Improved connectivity** — Broker/feed connection improvements.
- **Overall performance** — General speed/efficiency gains.

### Connectivity Updates
- **Interactive Brokers and CQG API update** — Both updated to latest API versions.
- **Native order modification** — Order editing on IB and CQG built in directly.
- **Server-side OCO on IB and CQG** — OCO groups created on the server for both.
- **CQG server-side OCO limits** — Multiple take-profit orders still face API restrictions on CQG.
- **Portfolio Mode toggle** — Per-connection toggle: net position (size, price, P/L) from broker/feed, or calculated from average price as before.

### Trading and Execution
- **Position size calculator on the Trading Panel** — Sizing directly on the panel, faster than the Buy/Sell calculator.
- **Client-side OCO on unsupported orders** — Orders lacking server-side OCO support can be grouped client-side.
- **P/L in ticks** — Daily P/L and Open P/L shown in ticks instead of currency (Options > Settings).
- **Breakeven button** — Moves existing stops to the average trade price, or creates a stop if none exists.
- **Custom Breakeven offset** — Stop placed a set number of ticks above entry (Options > Settings).
- **Breakeven and trading hotkeys** — Configurable shortcuts for Buy Bid, Sell Ask and Breakeven.
- **Dotted entry-to-exit line** — Entry and exit levels joined by a dotted line on the chart.
- **Automatic commissions in reports** — Commissions from filled orders feed strategy reports, sourced from the trading provider.
- **Trade Copier parent accounts** — Any connection, including brokers, can be a parent account.

### Charting and Drawings
- **Customizable preset timeframes** — Select and edit preset timeframes.
- **Y-axis vertical scroll** — Mouse wheel scrolls vertically over the Y axis.
- **Tick-rounded drawing prices** — Y-axis price levels snap to tick size for lines, rectangles etc.
- **Rectangle mid-line** — Rectangles can show a mid line.
- **Annotation locking** — Annotations can be locked.
- **Clone drawing shortcut** — Shortcut duplicates a drawing.
- **Drawing visibility toggle** — One toggle hides/shows all drawings.
- **Pencil freehand annotation** — Freehand drawing tool.

### Indicators
- **Anchored (Fixed Range) Developing VWAP** — New drawing-tool indicator on the toolbar.
- **Deep Profiles peak/valley filter** — Show only peaks/valleys outside the Value Area.
- **Deep Print footprint sizing** — Size/proportion relative to bar (as before), manual value, or automatic value.
- **Delta Divergence background markers** — Background markers option.

### Replay
- **Play/Pause hotkey** — Keyboard toggle for replay playback.
- **x400 speed button** — Sets replay speed to 400x.
- **Manual speed entry** — Type an exact replay speed or adjust with control buttons.

### Various
- **Customizable drawing toolbar button** — The drawing-tools button on the chart toolbar can be customised.
- **Touchpad and gesture improvements** — For laptops and Mac.
- **Language conflict fix** — Conflict with certain Eastern European languages/countries resolved.

### Closing
Final notes: practical fixes, new indicators, footprint and big-trade enhancements, execution reliability, workflow efficiency; feedback-driven; further updates planned. Signed Antonio Sartorello, February 8, 2026.

---

## DeepDom beta (May 18, 2026) — every item under its heading
Source: https://www.deepcharts.com/changelog/deepdom-beta (fetched OK, complete). Author line: Deepcharts Team, May 18, 2026. Intro: DeepDom is a dedicated liquidity and order-flow platform built around the Heatmap, merging live DOM limit-order data with real-time Time & Sales execution data in one visual interface, after months of development.

### Main Features
- **Heatmap** — Core component; plots resting limit orders across price and time from MBO/MBP data, showing where liquidity builds, shifts or disappears.
- **Volume Bubbles** — Plots every market execution tick by tick, showing where and how aggressively trades hit resting liquidity.
- **Advanced Time & Sales** — Live trade feed with dual filters, colour coding for aggressive buyers/sellers, configurable audio alerts for both filters.
- **Big Order Highlight (MBO)** — Marks unusually large individual orders on the Heatmap and DOM Levels panel, with two configurable size tiers, as possible support/resistance signals.
- **DOM Levels** — Live bid/ask quantities beside the Heatmap in three modes: MBP (combined total per level), Biggest MBO (largest single order per level), MBP with Bigger MBO (both).
- **Market Structure Meters** — Gauges: Regime (volatility level), Near Liquidity (sentiment from liquidity closest to price), Far Liquidity (sentiment from liquidity farther away).
- **Replay** — Replays orders and liquidity tick by tick, to the second; granular backtester; automated trading journal.

### Connectivity
- **Shared bridge** — Same data-feed bridge as DeepCharts; one set of credentials/settings works on both.
- **Rithmic** — MBO and MBP supported; NYC Area gateway added.
- **dxFeed** — MBO and MBP supported; MBO requires a Level 2 market-depth subscription.
- **RAM** — **8 GB minimum; 16 GB recommended** when running DeepCharts and DeepDom together.
- **Network** — At least **20 Mbps** download with the data-feed provider.
- **Bandwidth/memory note** — Tick-level and MBO data needs more memory/bandwidth than standard charting; L2 significantly more than L1.
- **Rithmic RAPI** — Recommended, most stable protocol. For RTrader Pro plug-in mode, set Quotes and Order Book sliders to "No Max" under Window >> Preferences >> Performance to avoid delays in fast markets.
- **dxFeed MBO setup** — Level 2 subscription plus MBO enabled in Feed Settings.

### UI/UX Enhancements
- **Enhanced Zoom** — Zoom out further while keeping charts readable.
- **Bid/Ask Line Smoothing** — Smoother Bid and Ask lines.
- **General UI/UX improvements** — Unspecified cleanup and responsiveness.

### Various
- **RAM readout on toolbar** — First value = total system RAM use; bracketed value = DeepDom's own usage.
- **Free Heavy (RAM)** — Options >> Tools >> Utility >> Free Heavy (RAM) to release memory manually.

### Diagnostic Tool
- **Built-in diagnostic** — ? icon on the control bar → Contact Support runs an automatic PC and network diagnostic and sends it to support.

### Trading Safety
- **Order frequency protection** — Manual order submissions capped at **6 per second** by default; Cancel and Flat don't count; adjustable under Options >> Settings >> Trading.

### Closing
DeepDom described as a starting point / beta foundation; trader feedback guides what comes next. Signed Deepcharts Team.

---

## Roadmap (page published Oct 26, 2026) — every item, status, dates
Source: https://www.deepcharts.com/roadmap (fetched OK). Title "Deepcharts Roadmap", H1 "What's Next on Deepcharts", subtitle "Roadmap of Deepcharts". **The page has no per-item status badges, checkmarks or "released/done" markers.** The only status text is "Work in progress." (under 2026 Q4), "Next" (after the Q4 items, with no item attached) and "Coming soon." (under 2027). The homepage navigation has no link to the roadmap.

**ROADMAP ITEMS ARE NOT RELEASED FEATURES.** None of them appears in any changelog entry (the latest changelog is v16, Aug 13, 2026). The date ranges for Oct 12–18 and Oct 19–22 have passed relative to the fetch date with no completion marker, so their actual state is unknown.

### 2026 — Q4 ("Work in progress.")
| Dates (page) | Item (page title) | Description (page) | Status |
|---|---|---|---|
| October 12–18 | Build your C# Custom Indicators on Deepchart (Client-Side) | Build and monetize your own studies and indicators without paying $30 fees. | Roadmap only; no release marker |
| October 12–18 | Deepchart Web Beta Release | Access Deepchart Web. Free for public feeds like Cryptos, CFD, Delayed Futures. | Roadmap only; no release marker |
| October 19–22 | Build your Custom Indicators Server Side | Host your indicators on our server and protect your intellectual property. | Roadmap only |
| October 25–31 | Deepchart Marketplace Release | Get approved and sell your studies on our marketplace. | Roadmap only |
| October 25–31 | Deepchart Web Stable Release | (Same text as the Marketplace item — apparent copy error on the page.) | Roadmap only |
| Early November | Deepchart – Mac Version Beta | Run Deepchart and DeepDom natively on macOS. | Roadmap only |
| Early November | Monthly Subscriptions | Automatic monthly billing for more affordable solutions. | Roadmap only |

### 2027 ("Coming soon.")
- **TBA — More on the way** — "We're planning the next wave of Deepcharts releases. Stay tuned — this roadmap grows as we ship." (no items)

Page chrome: "-25% to DeepGamma Web offers / DeepGamma Web flash sale" banner (countdown shows all zeros) linking to ./pricing/deepgamma-web; free e-book banner. Note: a "DeepGamma Web" product is therefore being sold now even though "Deepchart Web" is still a roadmap item; the two are not the same thing on the site.

---

## Blog — list, then the fetched posts' feature announcements
Source: https://www.deepcharts.com/blog (fetched OK; 18 posts, no pagination shown). All URLs are https://www.deepcharts.com/blog/<slug>.

| # | Date | Title | Author | URL slug |
|---|---|---|---|---|
| 1 | Oct 22, 2026 | Zero gamma, explained: the most quoted line on the map | Deepcharts Team | zero-gamma |
| 2 | Oct 14, 2026 | Put walls and call walls, explained: the map of concentrated exposure | Deepcharts Team | put-call-walls |
| 3 | Oct 12, 2026 | The Flipper: the trader who owned the Bund | Deepcharts Team | paul-rotter-flipper-story |
| 4 | Sep 30, 2026 | Vanna and charm, explained: the Greeks that move delta while price stands still | Deepcharts Team | option-vanna-charm |
| 5 | Sep 27, 2026 | Vega, explained: the dial that prices the whole curve | Deepcharts Team | option-vega |
| 6 | Sep 24, 2026 | Convexity, explained: the bend all that rent is buying | Deepcharts Team | option-convexity |
| 7 | Sep 22, 2026 | Theta, explained: the rent everyone pays for optionality | Deepcharts Team | option-theta |
| 8 | Sep 16, 2026 | Gamma, explained: the acceleration behind the market's character | Deepcharts Team | option-gamma |
| 9 | Sep 12, 2026 | Delta, explained: the number that turns options into futures orders | Deepcharts Team | option-delta |
| 10 | Sep 10, 2026 | 99% Accuracy. But What Does It Measure? | Rodolfo Sartorello | 99-percent-accuracy-cboe-options-positioning |
| 11 | Sep 8, 2026 | Option Greeks. The five numbers behind every option price | Deepcharts Team | option-greeks |
| 12 | Aug 16, 2026 | Single-stock futures are live. The single-name tape just became readable. | Deepcharts Team | single-stock-futures-order-flow |
| 13 | Jul 28, 2026 | Gamma Exposure: the flow that moves the futures before you see it | Deepcharts Team | gamma-exposure |
| 14 | May 15, 2026 | Institutional Execution Algorithms: A Comparison of Volume-Driven and Price-Driven Execution Strategies | Deepcharts Team | vwap-volume-weighted-average-price-trading |
| 15 | Apr 13, 2026 | Footprint Charts: The Order Flow Tool That Shows What Candles Hide | Deepcharts Team | everything-you-need-to-know-about-footprint-charts-in-trading |
| 16 | Apr 8, 2026 | Deep Trades & Big Trades Explained: How to Spot Institutional Activity Using Order Flow | Deepcharts Team | deep-trades-big-trades-orderflow |
| 17 | Feb 25, 2026 | Volume Profile Explained: How Smart Money Really Moves the Market | Deepcharts Team | how-to-use-volume-profile-in-trading |
| 18 | Feb 25, 2026 | A Free Beginner Guide to the Basics of Orderflow and Market Mechanics | Deepcharts Team | free-beginner-guide-to-orderflow |

No 2026 post title literally contains "DeepGamma", "DeepDOM", "Web", "replay" or "backtester". Posts fetched in full (7, all 2026) were chosen for "live"/release wording, indicator names, and gamma/Cboe content:

### 12. Single-stock futures are live (Aug 16, 2026) — product claims
- Single-stock futures supported "from day one": platform is futures-native, CME single-stock futures added as new symbols, not a new module. (Matches v16 "Various: single-stock futures support and symbols added".)
- Footprint reads the single-name tape as it reads ES; DOM (DeepDOM) shows the order book in the new contracts; Volume profiles map overnight-session levels; Deep Pattern Builder lets users define conditions on the new symbols and measure behaviour; Replay re-runs earnings-night price action the next morning.
- Data feeds named: dxFeed and Rithmic as the premium data infrastructure carrying CME products.
- DeepGamma direction (not a release): the "regime plus key levels" approach from real options data "will extend naturally" to single names as the derivatives stack matures.
- CME figures (50+ names, 77 contracts, 55 standard + 22 Micro, $0.01 tick, ~23-hour trading) are exchange facts, not product claims.

### 16. Deep Trades & Big Trades Explained (Apr 8, 2026) — product claims
- Deepcharts displays unusually large executed orders as configurable "orderflow bubbles" (Deep Trades); three readings described (aggressive buying, aggressive selling, absorption) as interpretations, no numeric threshold.
- Claims Big Trades, orderflow bubbles, Footprint, DOM and Volume Profile combine in one workflow. Links a video. No version, settings or data requirements. (Note: this post predates the v15.6 rename, where the old "Deep Trades" became "Big Trades" and a new MBO-based "Deep Trades" was introduced.)

### 13. Gamma Exposure (Jul 28, 2026) — product claims
- GEX on the chart announced as "coming" (not yet live at post date), built on Cboe-reported market-maker positioning; later delivered in v16 (Aug 13, 2026).
- Existing "naive" DeepGamma map assumes dealers long calls / short puts (stated as an assumption).
- Deepcharts is licensed by Cboe for Open–Close data (volume by participant class: market makers, firms, broker/dealers, customers; customer flow split by trade size and open/close).
- Per-strike outputs: call wall, put wall, zero gamma (gamma flip); aggregate GEX reading (positive/negative).
- Coverage: SPX and SPXW complete (Cboe-only listing); single-stock coverage not complete.
- Net MM inventory accumulated from reported flow read against customer open/close data (not observed directly). Methodology page "How we build it" exists. DeepGamma Bootcamp playlist on YouTube.
- No update rate, release date or prices stated.

### 10. 99% Accuracy. But What Does It Measure? (Sep 10, 2026, Rodolfo Sartorello) — product/methodology claims
- Licensed Cboe data, "combining classified flows, prices, and volatility"; SPX only ("DeepGamma does one thing—SPX"); Cboe Open-Close by participant type, series, interval; uses IV and skew with quotes and Greeks.
- DeepGamma map represents the market-maker category reconstructed from exchange-recorded flows; total GEX can flip sign.
- **Real-time OI (in DeepCharts)**: an estimate "updated with Open-Close flows at every available interval" (official OI stays at the prior evening's figure intraday). Backtest, 55 sessions through July 31, 2026: active contracts (560,829 contract-days) error 5.12% (static morning OI) vs 3.03% (real-time OI); day before PM-settled expiration (20,372 contract-days) 46.07% vs 9.66% (~79% reduction); including closing trades improved the estimate in 54 of 55 sessions; day-before-expiry 67.9% of positive-OI observations within 10% error and 87.8% within 25%; estimated total 2.7% below official OI.
- **Hedge Profile**: starts from reconstructed MM positions, models how the theoretical hedge changes with price and volatility, expressed in underlying-equivalent units per index point; "risk context, not a prediction".
- Internal checks: archive of 186 sessions (Nov 3, 2025–Jul 31, 2026); median |daily net flow|/gross volume 4.9% for 0DTE series with ≥1,000 contracts MM volume; broadening "dealer" group changes a top-3 positive wall in half of snapshots, median Hedge Profile deviation 55%, total GEX sign flips one time in five.

### 1. Zero gamma, explained (Oct 22, 2026) — no product claims in the body (education only; banners only).
### 2. Put walls and call walls, explained (Oct 14, 2026) — no product claims in the body (education only).
### 15. Footprint Charts (Apr 13, 2026) — no product claims in the body (education only; references a video).

---

## Homepage claims and numbers
Source: https://www.deepcharts.com/ (fetched OK). Nav hrefs confirmed: Features → ./features/deepchart, ./features/deepdom, ./features/deepgamma; Pricing → ./pricing/deepchart, ./pricing/deepdom, Bundle → ./ (home); Data Feeds → ./datafeeds; Help Center → ./helpcenter; Log In → https://my.deepcharts.com/; flash-sale banner → ./pricing/deepgamma-web.

- Banner: "-25% TO DEEPGAMMA WEB OFFERS" / "DEEPGAMMA WEB FLASH SALE", countdown reads 00/00/00/00. Free e-book "100% FREE".
- Hero: "Uncover The Footprints of Smart Money"; "Your New X-ray Charts for Ultimate Precision and Informational Advantage"; "The Fastest Growing Orderflow Analysis and Trading Software".
- Stat strip: **+80 Indicators; +5 Deep Studies; +10 Templates; +0.015s Refresh Rate; "Behind Candlesticks"**.
- "Meet, Your Pro Trader Arsenal": Deep Prints, Deep Trades, Volume, DOM, Deep Replay, Execution, deepcharts.app; "Access Institutional Data" (sic "InstiItutional").
- "Follow The Smart Money By Seeing Their Trades": Real Time Institutional Activity (spots trapped/absorbed traders); Big Trades ("proprietary Technology"); Long Term Volume (swing-trader tools). "Leverage Your Own Data For Exponential Skill Building".
- "Analyze Trade, Backtest, Track all in One Place" ("No need for 100 platforms"): Trading Terminal (BUY/SELL ladders, bracket orders, OCO; mock UI ES-202509, BrokerSIM, MKT/LMT/STP/STP LMT); Auto-Tracker (records every trade, visual P&L history; mock +$12,847, ▲18.4%, 30D); Replay (historical price at any speed; mock NQ 5m, 2x); Strategy stats mock (90 days, 16 trades, 37% win rate, Avg R:R 3.7); Trade Copier (mirrors orders across every connected broker account in real time); On-Chart Trading (entries, SL/TP on chart); DOM Trading (heat-mapped depth ladder with bids, asks, traded volume in real time).
- DeepDOM section: "Liquidity Like You've Never Seen It" / "Your X-Ray Chart to Scan Liquidity" / "Markets seek liquidity. See it before anyone else"; no numbers.
- DeepGamma: no feature section on the homepage, only the banner and nav link.
- **Not on the homepage:** system requirements, MBO history length, replay history length, "2 weeks and counting" (or any "weeks and counting" phrase), pricing figures, data-provider or broker lists, FAQ. The mock-UI numbers are illustrative, not claims.

### Supplementary feature pages (official, reached via homepage nav; fetched for the numbers the task asked for)
**/features/deepgamma** (fetched OK): tagline "Anticipate options market makers' hedging flows and volatility regimes"; available on Deepcharts Desktop or Web. "Gamma Exposure from Actual MM Data": GEX from tagged CBOE data, **SPX only**; modules GEX Profile, Hedging Profile, Heatmap, GEX Summary, Gamma Levels. "Beyond Just Gamma": Deep Option Trades, Expected Move, Net Flow, Option Delta. "The Good Ol' Classics" (whole-market raw OI/volume): Put & Call Walls, Gamma & OI Profile, Gamma Bands, Options Volume. "Seamlessly Replay Gamma": **9 months history on desktop, 1 month on web "and expanding"**. "Real CBOE MM Data for SPX": "no assumptions", "100% certain" MM identification (marketing). "Basic Levels for NDX, QQQ, SPY": total market gamma by volume or OI plus put/call walls. "**1-Minute Resolution**" for SPX with real-time CBOE 1m data. Comparison table ("Most GEX Solutions" / "Most Orderflow Platforms" / DeepGamma): CBOE 1m Data; Natively on Orderflow Charts; Advanced Backtester (Orderflow + Optionflow); Big Flows, Options Delta, Gamma/GEX Profiles, Gamma Bands, Gamma Heatmaps. No prices, no system requirements.

**/features/deepdom** (fetched OK): "Behind the Scenes of Price Action"; "User Friendly and Hardware Efficient Liquidity Heatmap"; "Other Heatmaps" comparison lists: easy on the CPU, easy to use, advanced backtester, **0.01s precision**, stop-run market regime; **add-ons (extra cost, price not stated): MBO Bundle, Iceberg Tracker, Stop Run Indicator**; "Bootcamp with Top Traders". "Granular Data Backtester": replay every order and liquidity "to the tick, to the seconds", automated trading journal. "Iceberg Detector": identifies "Smart money Absorption Walls (orderblocks?)" from MBO data. "On-Chart Stop Runs". "Volume Profile & Orderflow Tools" on top of the heatmap. **Not on the page:** refresh rate, replay history length, MBO history length, "weeks and counting", provider names, system requirements, prices.

**/features/deepchart** (fetched OK): "Institutional-grade Trading Platform". Six proprietary models: Deep-M Effort, Deep-M IVB (marked NEW), Deep Trades, Deep V-Tracker, Deep Pattern Builder, Deep Swing Profile. Arsenal: Deep Prints, Deep Trades, Volume, DOM, Deep Replay, Execution. "Meet, Deep Print" footprint types: Classic Footprint, Orderflow Profile, Delta Profile, Big Trades. "Replay every Order, to the tick Without Limits" (no history length). #1 Volume Profile & Market Profile; #2 Imbalance Tracker; #3 Speed of Tape (book speed, aggression, HFT activity); #4 VWAP (daily/weekly/monthly, custom drawing, automated placement); #5 Advanced DOM Scalping with **0.25 s refresh rate**, trading terminal, spoofing detection. "Every Flavour of Delta": Deep Delta, Cumulative Delta, Delta Profiles, Chart CVD. **Not on the page:** providers, brokers, system requirements, prices, history lengths.

---

## Integrations page
Source: https://www.deepcharts.com/integrations (fetched OK). "Integrate our Tech" is a B2B offer: businesses can add DeepCharts' order-flow technology to their own services; five audiences listed — **brokers, prop firms, journals, platforms, trading floors**. Single CTA: "Get in touch with our team for custom B2B Tech solutions". **No integration features, APIs, SDKs, technical specifications, data contracts or partner pricing are listed**; the page only directs to contact. Rest of page is site nav and legal footer.

---

## Classification table
Status key: **CONFIRMED CURRENT** = named in a release note (changelog page). **ROADMAP** = roadmap page only. **UNVERIFIABLE** = marketing/feature-page or blog claim only, not in a release note. Products: DC = DeepChart/DeepCharts desktop, DD = DeepDOM, DG = DeepGamma (Suite inside DC desktop and/or DeepGamma Web).

| Feature | Product | First seen (version/date) | Status | Source URL |
|---|---|---|---|---|
| DeepGamma Suite (real CBOE participant data on chart; MM positioning, GEX, options flow) | DG/DC | v16, 2026-08-13 | CONFIRMED CURRENT | https://www.deepcharts.com/changelog/v16 |
| SPX 1-minute update rate (CBOE 1m data) | DG | v16, 2026-08-13 | CONFIRMED CURRENT (also feature page) | changelog/v16; features/deepgamma |
| SPX 9 months options backtesting (desktop) | DG | v16, 2026-08-13 | CONFIRMED CURRENT | changelog/v16; features/deepgamma |
| DeepGamma Web: 1 month replay history "and expanding" | DG Web | features page, 2026-10-26 | UNVERIFIABLE | https://www.deepcharts.com/features/deepgamma |
| NDX/QQQ/SPY classic options and gamma indicators (basic levels) | DG | v16, 2026-08-13 | CONFIRMED CURRENT | changelog/v16 |
| Option Chart window (New → Option Chart; Select Instrument NDX/QQQ/SPX/SPY) | DG/DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Option Chart Templates Bar (7 shortcuts; right-click → settings) | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| C/P Σ Call/Put Profile | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| C/P L Call/Put Levels | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| GAMMA-P Gamma Profile | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| GAMMA-E Gamma Envelopes (Zero/Major/Minor Gamma) | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| OI (RT) Option Levels (source: OI RT / GEX / Market Maker) | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| GEX-P GEX Profile (CBOE MM) | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| GEX-H GEX Heatmap (real-time MM GEX) | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| Shared Orderflow templates ES/NQ/GC (Templates → Shared → OF Version) | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Shared workspaces by tier (Pro / Advanced / Orderflow) | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Option Chart shared templates (Option Chart → Template → Shared) | DG | v16 | CONFIRMED CURRENT | changelog/v16 |
| Advanced DOM: multiple indicator profiles at once | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Advanced DOM: reorder profiles up/down | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Custom app themes (Options → Settings → Theme) | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Risk Manager Quantity Limit (incl. pending orders) | DC | v16 (restored) | CONFIRMED CURRENT | changelog/v16 |
| Stop and Target ALL on all connections (client-side fallback) | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Session Marker: VWAP; Multiple/Single split; level extension | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Overlay Timeframe Vertical (new) | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Overlay Timeframe Highlight: candle limit; previous-bar extension | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Deep Stats: COT percentage | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Time Filter + session auto line reset (Auction Gap Tracker, Unfinished Auction, Imbalance Tracker) | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Deep Trades on-chart text | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Big Trades / Deep Trades hover tooltips | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Rithmic connectivity improved for NG | DC | v16 | CONFIRMED CURRENT | changelog/v16 |
| Single-stock futures support and symbols | DC | v16 (blog Aug 16) | CONFIRMED CURRENT | changelog/v16; blog/single-stock-futures-order-flow |
| Add Chart creates configurable tab | DC | v15.6, 2026-06-24 | CONFIRMED CURRENT | https://www.deepcharts.com/changelog/v15.6 |
| Compact Chart Tabs mode | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Chart Grouping across windows (sync, attach, detach) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Full Depth DOM support | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| DOM "Number of Levels Show" setting | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Big Trades (renamed from old Deep Trades) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Deep Trades (new MBO-based; ○ ● ■ ◆ markers) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Deep Trades MBO requirement (Rithmic L1 sufficient; dxFeed L2 + DOM Type MBO) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Local MBO historical storage (no provider backfill) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Migrate / Compress database utility (up to 90% smaller; 10–15 min migration) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Deep Print enhanced zoom (auto-scaling text) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Deep Print multi-column (up to 4) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| On Candle Stats: candle duration in seconds | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| FVG Identifier: separate buy/sell colours | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| NQ Efforts alerts (sound selection, preview) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Imbalance Tracker: Imbalance Horizontal; Delta Percentage Horizontal | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Trade Copier backend performance | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Screenshot modes (Auto Save / Save Dialog / Copy / Copy and Auto Save; camera icon) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Important Levels time filtering | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Order frequency limits (Max Orders Per Second; Pause Time) | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Chart loading progress interface | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Contact Support auto PC specs | DC | v15.6 | CONFIRMED CURRENT | changelog/v15.6 |
| Money management / portfolio interface | DC | v15, 2026-02-08 | CONFIRMED CURRENT | https://www.deepcharts.com/changelog/v15 |
| Profile Chart component (TPO + Volume Profile); TPO indicator improvements | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Trailing Stop | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Auto Breakeven; Breakeven button; custom tick offset | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Automatic Big Trade size analysis; Big Trades visual options | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Deep Pattern Builder auto-backtesting | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| IB and CQG API update; native order modification; server-side OCO (CQG multi-TP limits) | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Portfolio Mode toggle per connection | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Position size calculator on Trading Panel | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Client-side OCO for unsupported orders | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| P/L in ticks | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Hotkeys: Buy Bid, Sell Ask, Breakeven | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Dotted entry-to-exit line | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Automatic commissions in strategy reports | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Trade Copier: any connection (incl. brokers) as parent | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Customizable preset timeframes | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Y-axis mouse-wheel vertical scroll | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Tick-rounded drawing prices | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Rectangle mid-line | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Annotation locking; clone shortcut; hide-all-drawings toggle; pencil freehand | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Anchored (Fixed Range) Developing VWAP | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Deep Profiles peak/valley filter outside Value Area | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Deep Print footprint sizing (bar-relative / manual / auto) | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Delta Divergence background markers | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Replay: play/pause hotkey; x400 button; manual speed entry | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| Customizable drawing toolbar button; touchpad/gesture improvements; Eastern European locale fix | DC | v15 | CONFIRMED CURRENT | changelog/v15 |
| DeepDOM Heatmap (MBO/MBP resting liquidity over time) | DD | DeepDom beta, 2026-05-18 | CONFIRMED CURRENT | https://www.deepcharts.com/changelog/deepdom-beta |
| Volume Bubbles (tick-by-tick executions) | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Advanced Time & Sales (dual filters, colour coding, audio alerts) | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Big Order Highlight (MBO), two size tiers | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| DOM Levels (MBP / Biggest MBO / MBP with Bigger MBO) | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Market Structure Meters (Regime, Near Liquidity, Far Liquidity) | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| DeepDOM Replay to the second; granular backtester; automated trading journal | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Shared data bridge with DeepCharts | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Rithmic MBO+MBP; NYC Area gateway; RAPI recommended; RTrader Pro "No Max" setting | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| dxFeed MBO+MBP (MBO needs Level 2) | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Requirements: 8 GB RAM min / 16 GB with DeepCharts; ≥20 Mbps download | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Enhanced zoom; Bid/Ask line smoothing | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Toolbar RAM readout; Free Heavy (RAM) utility | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Built-in PC/network diagnostic via Contact Support | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| Order frequency cap 6/sec default (Cancel/Flat exempt) | DD | DeepDom beta | CONFIRMED CURRENT | changelog/deepdom-beta |
| C# custom indicators, client-side (monetise without $30 fees) | DC | Roadmap Oct 12–18, 2026 | ROADMAP | https://www.deepcharts.com/roadmap |
| Deepchart Web Beta (free for public feeds: cryptos, CFD, delayed futures) | DC Web | Roadmap Oct 12–18, 2026 | ROADMAP | roadmap |
| Custom indicators server-side (IP protection) | DC | Roadmap Oct 19–22, 2026 | ROADMAP | roadmap |
| Deepchart Marketplace | DC | Roadmap Oct 25–31, 2026 | ROADMAP | roadmap |
| Deepchart Web Stable Release | DC Web | Roadmap Oct 25–31, 2026 | ROADMAP | roadmap |
| Deepchart / DeepDom native Mac beta | DC/DD | Roadmap early Nov 2026 | ROADMAP | roadmap |
| Monthly subscriptions | all | Roadmap early Nov 2026 | ROADMAP | roadmap |
| DeepGamma Web (sold now; -25% flash sale; 1-month history) | DG Web | homepage/feature page, Oct 2026 | UNVERIFIABLE (no release note) | https://www.deepcharts.com/ ; features/deepgamma |
| +80 indicators; +5 Deep Studies; +10 templates | DC | homepage | UNVERIFIABLE | https://www.deepcharts.com/ |
| 0.015 s refresh rate | DC | homepage | UNVERIFIABLE | https://www.deepcharts.com/ |
| 0.25 s Advanced DOM refresh rate; spoofing detection | DC | features/deepchart | UNVERIFIABLE | https://www.deepcharts.com/features/deepchart |
| 0.01 s precision (heatmap) | DD | features/deepdom | UNVERIFIABLE | https://www.deepcharts.com/features/deepdom |
| Auto-Tracker (trade history, P&L), Trade Copier real-time mirroring, On-Chart Trading, DOM Trading ladder | DC | homepage | UNVERIFIABLE (components partly corroborated by v15/v15.6 Trade Copier notes) | https://www.deepcharts.com/ |
| Proprietary models: Deep-M Effort, Deep-M IVB (NEW), Deep V-Tracker, Deep Swing Profile | DC | features/deepchart | UNVERIFIABLE | features/deepchart |
| Speed of Tape; VWAP daily/weekly/monthly with automated placement; Deep Delta / Cumulative Delta / Delta Profiles / Chart CVD | DC | features/deepchart | UNVERIFIABLE | features/deepchart |
| Footprint types: Classic Footprint, Orderflow Profile, Delta Profile, Big Trades | DC | features/deepchart | UNVERIFIABLE (Deep Print itself is in v15/v15.6) | features/deepchart |
| DeepDOM add-ons: MBO Bundle, Iceberg Tracker, Stop Run Indicator; Iceberg Detector; On-Chart Stop Runs | DD | features/deepdom | UNVERIFIABLE (not in DeepDom beta notes) | features/deepdom |
| DeepGamma modules: Hedging Profile, GEX Summary, Gamma Levels, Deep Option Trades, Expected Move, Net Flow, Option Delta, Gamma & OI Profile, Gamma Bands, Options Volume, Put & Call Walls | DG | features/deepgamma | UNVERIFIABLE (only GEX Profile/Heatmap, Gamma Envelopes, C/P Levels, OI RT are in v16) | features/deepgamma |
| Real-time OI estimate (Open-Close flows each interval; 55-session backtest figures) and Hedge Profile | DG | blog Sep 10, 2026 | UNVERIFIABLE (blog methodology; "OI (RT)" shortcut is in v16) | blog/99-percent-accuracy-cboe-options-positioning |
| Cboe Open–Close data licence; SPX/SPXW complete coverage; single-stock options not complete | DG | blog Jul 28, 2026 | UNVERIFIABLE | blog/gamma-exposure |
| B2B "Integrate our Tech" (brokers, prop firms, journals, platforms, trading floors) | all | integrations page | UNVERIFIABLE (offer only, no spec) | https://www.deepcharts.com/integrations |

---

## Coverage
- Pages fetched successfully: **9 of 9** required pages (changelog index, v16, v15.6, v15, deepdom-beta, roadmap, blog index, homepage, integrations). Plus 7 blog posts (zero-gamma, put-call-walls, gamma-exposure, 99-percent-accuracy-cboe-options-positioning, single-stock-futures-order-flow, deep-trades-big-trades-orderflow, everything-you-need-to-know-about-footprint-charts-in-trading) and 3 supplementary official feature pages (/features/deepchart, /features/deepdom, /features/deepgamma) — all OK.
- Failures: guessed URLs /deepgamma, /deepdom, /deepchart and /deepgamma-web returned HTTP 404 (not real pages; the real ones are under /features/ and /pricing/). No required page failed.
- Limitation: WebFetch's summariser would not return verbatim text; items are faithful itemised paraphrases with page names/numbers/paths preserved (see note at top). Short quoted fragments only where shown.
- Numbers asked for but **absent from every fetched page**: "2 weeks and counting" (or any "weeks and counting"), MBO history length, DeepDOM replay history length, DeepChart replay history length, system requirements for DeepChart (only DeepDOM beta gives 8/16 GB RAM and 20 Mbps). Present: 0.015 s refresh (homepage), 0.25 s Advanced DOM refresh (features/deepchart), 0.01 s precision (features/deepdom), SPX 1-minute update (v16, features/deepgamma), 9 months SPX options history desktop / 1 month web (v16, features/deepgamma), 6 orders/sec default cap (DeepDom beta), up to 4 Deep Print columns and up to 90% DB compression (v15.6), x400 replay (v15).
- Not explored: /pricing/deepchart, /pricing/deepdom, /pricing/deepgamma-web (pricing/tiers), /datafeeds (provider list), /helpcenter (DeepGamma indicator breakdown referenced by v16), /e-book, /affiliate, /careers, the remaining 11 blog posts (Greeks series, Flipper story, execution algorithms, volume profile and beginner guides — education titles), my.deepcharts.com (login; never attempted), any video content linked from posts.
