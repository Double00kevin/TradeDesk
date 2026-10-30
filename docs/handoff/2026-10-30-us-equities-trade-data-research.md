# US equities trade data for the chart — what Schwab gives, what it cannot, and the options

Date: October 30, 2026. Branch `docs/us-equities-trade-data`. Research only: no code change, no spending, no account action. Kevin decides.

## 1. Plain answer

On stock charts (QQQ, SPY, META and the rest) the desk marks the iceberg, sweep and absorption signals disabled, each saying what it needs (individual trades, the aggressor side, and for two of them order-book data) and that Schwab level 1 carries no individual trades. Those messages are correct and they are **not a pulling mistake**. This is how Schwab designed its feed, not a fault on either side. Schwab's Trader API does not publish a trade-by-trade feed for stocks at all, so no change to TradeDesk can get it from Schwab.

To get full stock data on the chart (every trade, its size, and whether the buyer or the seller was the aggressor) TradeDesk needs a second stock-data source. The realistic choices are listed in section 5. The recommended path is in section 6 and starts at $0.

## 2. What was checked

| Source | What it says |
|---|---|
| Google Drive, `07 - Tools and Platforms > Schwab API Docs > streamer-docs.md` (Schwab's official streamer documentation, captured October 21) | Thirteen streamer services. None is a time-and-sales or trade feed. The text "TIMESALE" does not appear once. |
| Repo copy [docs/SCHWAB_TRADER_API_REFERENCE.md §11.2](../SCHWAB_TRADER_API_REFERENCE.md) | Same service list: LEVELONE_EQUITIES / OPTIONS / FUTURES / FUTURES_OPTIONS / FOREX, NYSE_BOOK, NASDAQ_BOOK, OPTIONS_BOOK, CHART_EQUITY, CHART_FUTURES, SCREENER_EQUITY, SCREENER_OPTION, ACCT_ACTIVITY. |
| Desk code [server/desk/schwab.mjs](../../server/desk/schwab.mjs) | Subscribes LEVELONE_EQUITIES (fields 0–5, 8–12, 17, 18, 32–35, including Last Price and Last Size) and CHART_EQUITY (minute bars) for every stock; NASDAQ_BOOK / NYSE_BOOK only if Schwab's userPreference grants `level2Permissions`. Every Schwab service that carries stock prices or volume is already read. |
| Live desk, `GET /api/desk/snapshot?market=schwab|US:QQQ` (October 30, 13:48 CT) | `session.reason = quote-only-source`, `bars.coverage.capability = "quote-only: OHLC from level-1 last prices; volume from provider minute bars when present; no aggressor side"`, `footprint5m.state = unavailable`, `price.last.provenance = level-1-last-price`. |

Why level 1 is not a trade feed, in Schwab's own terms: LEVELONE_EQUITIES is a **"Change"** delivery, meaning Schwab sends only the fields that changed and **conflates** (merges) updates. If three trades print in the same instant you get one "last price / last size" update, not three prints. There is no sequence number, no trade condition, no exchange-stated buy/sell side. Level 2 (NASDAQ_BOOK / NYSE_BOOK) is "Whole" delivery: throttled aggregated snapshots by price, not order events. So the three signals can never run on Schwab data, and the equity footprint stays "unavailable". This is by design on Schwab's side.

## 3. What the chart actually needs

| Need | Why |
|---|---|
| Every trade: time, price, size, exchange, conditions | Footprint volume by price, trade counts, iceberg / sweep / absorption detection, VWAP from traded volume. |
| The best bid and ask at the moment of each trade | To tell buyer-initiated from seller-initiated trades when the feed does not say (section 4). |
| Exchange-stated aggressor side | The only "true" side. Only direct exchange feeds carry it, and only for that exchange's own trades. |
| Order-book events (market by order) | DeepDOM-style analytics for stocks. Optional; a later step. |

Futures already have all of this from Rithmic (trade prints with the exchange aggressor field, depth with entitlement). Stocks have none of it today.

## 4. The aggressor-side fact nobody advertises

For US stocks the consolidated tape (the SIP, what every $99–$199 vendor resells) **does not carry a buy/sell flag**. A trade record is price, size, exchange, conditions, timestamps. Every retail stock platform that colours trades buy or sell **infers** it: a trade at or above the ask is a buy, at or below the bid a sell, in between by the direction of the last price change (the "quote rule" / "tick rule", the Lee-Ready method). TradeDesk's standing rule for futures is "a blank side stays unknown, never guessed". For stocks the choice is Kevin's:

- keep that rule: stock footprints show volume by price without side colouring, and the three signals stay off; or
- allow an **inferred** side for stocks, labelled as inferred in provenance everywhere it appears (separate from Rithmic's exchange-stated side), which turns on the coloured footprint, delta and the **sweep** signal with a documented approximation. Iceberg (needs order ids / market by order) and absorption (needs depth) stay off until an order-book source exists (section 5, Databento).

The only way to get a stated side for stocks is a direct exchange feed. Databento's Nasdaq TotalView-ITCH gives it for executions against displayed Nasdaq orders (hidden-order and auction trades come as side "None"), and only for trades executed on Nasdaq, not the other 15 exchanges.

## 5. The options (verified October 30, 2026)

| Source | What you get | Side | Cost (individual) | Fit for TradeDesk |
|---|---|---|---|---|
| **Schwab Trader API** (have) | Level 1 conflated last price/size, minute bars, option chains; level 2 snapshots only with permission | none | $0 | Keeps its current job: quotes, chains for gamma, minute bars. Cannot give trades. |
| **Alpaca Market Data, Basic** | Real-time trades and quotes over WebSocket (JSON) from **IEX only** (one exchange, a small share of volume); 30 symbols | none; infer | $0 | Right for building and proving the adapter: real prints, real conditions, same message format as the paid tier. Not enough volume coverage for live use. |
| **Alpaca Algo Trader Plus** | Real-time trades and quotes from **all US exchanges** (full SIP), unlimited symbols, 7+ years history | none; infer | $99/month | Simplest full-tape path. JSON WebSocket, Node-friendly, same code as Basic with one feed name changed. |
| **Massive (formerly Polygon.io), Stocks Advanced** | Real-time SIP trades and quotes over WebSocket, 20+ years history | none; infer | $199/month ("individual use only") | Equivalent to Alpaca Plus at twice the price; lower tiers are 15-minute delayed. |
| **Databento, Standard plan** | EQUS.MINI: composite top-of-book and trades from several exchanges/ATSs, no exchange license fees. XNAS.ITCH: full Nasdaq order book (market by order), trades with aggressor side on displayed executions, auction imbalances. 1 year of history included. | stated (Nasdaq executions only) | $199/month; XNAS.ITCH per-user exchange fee not stated on the public pages, to confirm before buying | Strongest data. Delivery is a binary protocol over raw TCP with Python / C++ / Rust clients and no Node client, so it needs its own bridge process (the Rithmic bridge pattern). |
| **Interactive Brokers** | Free streaming Cboe One + IEX (non-consolidated); paid consolidated subscriptions; API tick-by-tick trades | none | price list page blocked the automated read; not verified | Poor fit: API tick-by-tick reportedly capped at 5% of market-data lines (about 5 symbols) and one request per instrument per 15 s (unverified, from search summaries); needs TWS/Gateway running; a brokerage account. |
| **Rithmic** (have) | Nasdaq last trade and market statistics (TICK/TRIN) with exchange id Q | — | — | Not a stock trade feed; nothing found saying Rithmic carries TotalView or SIP trades. |
| **dxFeed** | Nasdaq TotalView and SIP products | — | business sales only; no retail price found | Not a retail path. |

Alpaca and Massive did not mention a non-professional subscriber agreement on the pages read; IBKR and Databento do distinguish professional from non-professional. Kevin should qualify as non-professional under the standard definition (a natural person not registered with the SEC/CFTC/an exchange and not an investment adviser); each vendor confirms it on its own form.

## 6. Recommended path (no spending until Kevin says so)

1. **Build at $0 on Alpaca Basic.** Add an equities trade adapter that reads Alpaca's WebSocket trades and quotes (IEX feed) into the desk's existing trade path (recorder, session tape, footprint, signals). Prove it on real prints with the same focused checks the Rithmic path has: replacements and corrections, no-future-data, session edges, cache invalidation. Creating the Alpaca account and keys is Kevin's action (standing rule: no credential or provider-account actions by Claude).
2. **Decide the stock-side rule** (section 4) before the footprint is coloured. Default proposal: inferred side allowed for stocks, labelled "inferred (quote rule)" in provenance and on the chart, never mixed with Rithmic's exchange-stated side.
3. **When Kevin decides to spend: Alpaca Algo Trader Plus at $99/month** switches the same adapter to the full tape (feed name `sip` instead of `iex`). That gives every trade on the chart: footprint and delta with an inferred side, VWAP from traded volume, trade counts, and the sweep signal. Iceberg and absorption still need order-book data (step 4).
4. **Later, if stock order-book analytics are wanted (DeepDOM-style, Differentiation work): Databento Standard.** Nasdaq market-by-order, depth and stated aggressor side through a small Python bridge process, alongside the Rithmic bridge. This is what turns the iceberg and absorption signals on for stocks (Nasdaq executions only). Confirm the XNAS.ITCH per-user exchange fee first.

What this does not change: Schwab stays the source for option chains (gamma), quotes and minute bars; nothing here touches Rithmic; nothing is bought, installed or signed up for by this report.

## 7. Sources

- Schwab streamer services: Drive `Schwab API Docs/streamer-docs.md` (official docs captured October 21, 2026) and [docs/SCHWAB_TRADER_API_REFERENCE.md §11.2, §11.8, §11.13](../SCHWAB_TRADER_API_REFERENCE.md).
- Alpaca plans and feeds: https://alpaca.markets/data , https://docs.alpaca.markets/docs/about-market-data-api , https://docs.alpaca.markets/docs/real-time-stock-pricing-data (trade message fields: symbol, id, exchange, price, size, conditions, timestamp, tape; no side).
- Massive (Polygon.io): https://massive.com/pricing , https://massive.com/docs/websocket/stocks/trades (trade fields: exchange, id, tape, price, size, conditions, SIP and participant timestamps, sequence, TRF; no side; Advanced = real-time, Developer = 15-minute delayed).
- Databento: https://databento.com/pricing (Standard $199/month, live data, no license fees; Plus $1,750 and Unlimited $4,500 license fees per month on annual contracts), https://databento.com/equities , https://databento.com/docs/datasets/xnas-itch (Order Executed → Trade record; Trade (Non-Cross) and Cross Trade → side None; order_id 0 because Nasdaq does not give the aggressor's order), https://databento.com/docs/datasets/equs-mini , https://databento.com/docs/portal/live-data .
- Interactive Brokers: https://www.interactivebrokers.com/en/pricing/market-data-pricing.php (free Cboe One + IEX streaming, non-professional definition; the price table did not render for the automated read), IBKR TWS API tick-by-tick documentation (5% of market-data lines, 15 s per instrument; pages returned 403 to the fetch tool and were read from search summaries only).
- Rithmic Nasdaq data: https://rithmic.com/post/rithmic-provides-access-to-nasdaq-market-data-including-market-statistics .
- dxFeed: https://dxfeed.com/market-data/equities-etfs/nasdaq-totalview/ .
