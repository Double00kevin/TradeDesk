# Alpaca Market Data API — reference for the TradeDesk equities trade feed

Captured from Alpaca's **official documentation only** (`https://docs.alpaca.markets`, public pages, read in Kevin's Chrome) on **2026-10-30**. This file is a development reference for `server/desk/alpaca.mjs`; it is **not** an approval to buy a plan, create an account, store keys or trade. The standing rules in [AGENTS.md](../AGENTS.md#oct10-reconciled-instructions) apply: Kevin's Alpaca keys are his (stored by him with `TradeDesk.cmd alpaca-keys`), no order endpoint is ever called, and no new data spending is decided here (the Algo Trader Plus plan is Kevin's purchase decision).

Every fact below names the page it came from. Nothing here comes from SDK READMEs, blogs or forum posts. Where TradeDesk adds an interpretation of its own, it is marked **TradeDesk's rule**.

## Sources (all read 2026-10-30)

| # | Page | URL |
|---|---|---|
| S1 | About Market Data API (plans, auth headers) | `https://docs.alpaca.markets/docs/about-market-data-api` |
| S2 | WebSocket Stream (connection, auth, subscribe, errors) | `https://docs.alpaca.markets/docs/streaming-market-data` |
| S3 | Real-time Stock Data (stock stream URL, channels, schemas) | `https://docs.alpaca.markets/docs/real-time-stock-pricing-data` |
| S4 | Historical API (base URL) | `https://docs.alpaca.markets/docs/historical-api` |
| S5 | Historical Stock Data (data sources / feeds) | `https://docs.alpaca.markets/docs/historical-stock-data-1` |
| S6 | Historical trades (REST reference) | `https://docs.alpaca.markets/reference/stocktrades-1` |
| S7 | Historical bars (REST reference) | `https://docs.alpaca.markets/reference/stockbars` |
| S8 | Latest quotes (REST reference) | `https://docs.alpaca.markets/reference/stocklatestquotes-1` |
| S9 | Latest trades (REST reference; excluded-conditions note) | `https://docs.alpaca.markets/reference/stocklatesttrades-1` |
| S10 | Condition codes / Exchange codes (REST reference) | `https://docs.alpaca.markets/reference/stockmetaconditions-1`, `https://docs.alpaca.markets/reference/stockmetaexchanges-1` |
| S11 | Market Data FAQ (403 checklist, IEX vs SIP, bar aggregation rules per condition) | `https://docs.alpaca.markets/docs/market-data-faq` |
| S12 | Getting Started with Market Data API (API keys) | `https://docs.alpaca.markets/docs/getting-started-with-alpaca-market-data` |

Not captured: the Alpaca dashboard (account-specific; Kevin's), the SDK pages, the "Stock Minute Bars" article linked from S3 (`alpaca.markets/learn/stock-minute-bars`, rendered as a different article when opened — the bar rules were taken from S11 instead, which carries the full table).

## 1. Plans and feeds (S1, S5, S11)

| | Basic | Algo Trader Plus |
|---|---|---|
| Price | Free (the default for paper and live accounts) | $99 / month |
| Securities | US stocks and ETFs | US stocks and ETFs |
| Real-time market coverage | **IEX** only | **All US stock exchanges** (SIP) |
| WebSocket subscriptions | **30 symbols** | Unlimited |
| Historical data timeframe | Since 2016 | Since 2016 |
| Historical data limitation | latest 15 minutes (S11: this is the **SIP** restriction — "to query any SIP trades or quotes in the last 15 minutes, you need the Algo Trader Plus subscription") | no restriction |
| Historical API calls | **200 / min** | **10,000 / min** |

- S5: `iex` is "a single US exchange that accounts for approximately ~2.5% of the market volume" and "the only feed that can be used without a subscription". `sip` "covers all US exchanges … consolidated by the Securities Information Processors: UTP (Nasdaq) and CTA (NYSE) … 100% of the market volume".
- S11: "All the latest endpoints (including the snapshot endpoint), require a subscription to be used with the SIP feed. For historical queries, the end parameter must be at least 15 minutes old to query SIP data without a subscription. The default value for feed is always the 'best' available feed based on the user's subscription." Without a subscription, `trades/latest?feed=sip` answers `{"code":42210000,"message":"subscription does not permit querying recent SIP data"}`.
- S11 (403 checklist, regular users): credentials go in the headers `APCA-API-KEY-ID` and `APCA-API-SECRET-KEY`; "when you reset your paper account, you need to regenerate your credentials"; hosts `data.alpaca.markets` (historical) and `stream.data.alpaca.markets` (live). An access key starting with `C` belongs to a broker partner; otherwise the user is a regular (Trading API) user.
- S11: Algo Trader Plus is subscribed in the Alpaca web UI ("Plans & Features" → "Upgrade to AlgoTrader Plus"). Kevin's decision; nothing in TradeDesk does this.
- S12: API keys are generated in the Alpaca dashboard ("API Keys section on the right sidebar"; a lost secret is regenerated there).

**TradeDesk's rule:** one setting, `settings.alpaca.feed` (`iex` default, `sip` for Algo Trader Plus), chooses both the stream path and the REST `feed` parameter; `delayed_sip` is not offered because the historical trades and bars endpoints (§4) take no such feed, so a delayed stream could not be back-filled. The plan is not queried (no account endpoint is called); it is inferred from the feed setting and from the server's own answers (auth error 409 "insufficient subscription" and symbol-limit error 405).

## 2. Authentication (S1, S2)

- REST (Trading API users): headers `APCA-API-KEY-ID: {KEY_ID}` and `APCA-API-SECRET-KEY: {SECRET_KEY}` (S1).
- WebSocket: either during the opening handshake with the same two HTTP headers (S2) or by a message after connecting: `{"action":"auth","key":"{KEY_ID}","secret":"{SECRET_KEY}"}` — "You must authenticate within 10 seconds" (S2). Success: `[{"T":"success","msg":"authenticated"}]`.
- Welcome message on connect: `[{"T":"success","msg":"connected"}]` (S2).
- Connection limit (S2): "in many subscriptions (or without one) this limit is 1"; a second connection gets `[{"T":"error","code":406,"msg":"connection limit exceeded"}]`. "If that connection is used by another 3rd party application, you will receive an error: 406".

**TradeDesk's rule:** the keys live only in Windows Credential Manager (target `com.tradedesk.local.alpaca/api_keys`, written by `scripts/desk/alpaca-keys.mjs`, read through `TradeDesk.CredStore.exe`); they are sent in the auth message after `connected` and in the two REST headers, never logged, never written to the repo or `runtime/`.

## 3. Stock stream (S2, S3)

- URL: `wss://stream.data.alpaca.markets/{version}/{feed}` with `v2/sip`, `v2/iex`, `v2/delayed_sip` (15-minute delayed SIP), `v1beta1/boats`, `v1beta1/overnight` (S3). "Any attempt to access a data feed not available for your subscription will result in an error during authentication."
- Test stream: `wss://stream.data.alpaca.markets/v2/test`, symbol `FAKEPACA`, "available all the time, even outside market hours" (S2). It is a stream of its own, not a feed of real symbols.
- Subscribe: `{"action":"subscribe","trades":["AAPL"],"quotes":["AMD","CLDR"],"bars":["*"]}` — additive ("contain what subscription you want to add"); `{"action":"unsubscribe", …}` subtracts. After each, the server sends the **whole** current subscription list: `[{"T":"subscription","trades":[…],"quotes":[…],"bars":[…],"updatedBars":[…],"dailyBars":[…],"statuses":[…],"lulds":[…],"corrections":[…],"cancelErrors":[…]}]` (S2, S3).
- "Subscription to trade corrections and cancel/errors is automatic when you subscribe to the trade channel" (S3).
- Message format: every server message is a JSON array `[{"T": "{message_type}", …}, …]`; control messages (`error`, `success`, `subscription`) "always arrive in arrays of size one"; data points may arrive several per array. "Our server buffers the outgoing messages but slow clients may get disconnected if their buffer becomes full." (S2)
- Content type: `Content-Type: application/json` (text) or `application/msgpack` (S2). TradeDesk uses JSON. Messages are clear text; compression per RFC 7692 is offered (S2).
- Errors (S2): 400 invalid syntax (also an invalid symbol format); 401 not authenticated; 402 auth failed; 403 already authenticated; 404 auth timeout; **405 symbol limit exceeded** ("your symbol subscriptions are the same as they were before you sent the request that failed"); **406 connection limit exceeded**; 407 slow client ("not guaranteed to arrive before you are disconnected"); **409 insufficient subscription** ("a data source not available in your subscription package"); 410 invalid subscribe action for this feed; 500 internal error.

### 3.1 Trade message `T: "t"` (S3)

| Field | Type | Meaning |
|---|---|---|
| `T` | string | `"t"` |
| `S` | string | symbol |
| `i` | int | trade ID |
| `x` | string | exchange code where the trade occurred |
| `p` | number | trade price |
| `s` | int | trade size |
| `c` | array of string | trade condition(s) |
| `t` | string | RFC-3339 timestamp with nanosecond precision |
| `z` | string | tape (`A`, `B`: NYSE-administered tapes; `C`: Nasdaq; S11) |

Example (S3): `{"T":"t","i":96921,"S":"AAPL","x":"D","p":126.55,"s":1,"t":"2021-02-22T15:51:44.208Z","c":["@","I"],"z":"C"}`. The wscat sample shows three AAPL trades at the same price from exchanges `K`, `Z`, `P` with ids 628, 75, 1465 within one millisecond — **the trade id is not unique across exchanges** (TradeDesk's observation of the official example).

**There is no buyer/seller or aggressor field.** (S3 schema; the research note of October 30 says the same of the SIP.)

### 3.2 Quote message `T: "q"` (S3)

| Field | Meaning |
|---|---|
| `S` symbol · `ax` ask exchange code · `ap` ask price · `as` **ask size in round lots** · `bx` bid exchange code · `bp` bid price · `bs` **bid size in round lots** · `c` quote condition(s) · `t` RFC-3339 timestamp (ns) · `z` tape |

Example (S3): `{"T":"q","S":"AMD","bx":"U","bp":87.66,"bs":1,"ax":"Q","ap":87.68,"as":4,"t":"2021-02-22T15:51:45.335689322Z","c":["R"],"z":"C"}`.

### 3.3 Bars `T: "b"` / `"d"` / `"u"` (S3)

- `bars`: minute bars "emitted right after each minute mark. They contain the trades from the previous minute. Trades from pre-market and aftermarket are also aggregated".
- `dailyBars`: emitted after each minute mark after the open, "contain all trades until the time they were emitted".
- `updatedBars`: "emitted after each half-minute mark if a 'late' trade arrived after the previous minute mark" (example: a 16:49:59.998 trade arriving after 16:50:00 produces an updated 16:49 bar after 16:50:30).
- Fields: `S`, `o`, `h`, `l`, `c`, `v` (int volume), `vw` (VWAP), `n` (number of trades), `t` (RFC-3339, the bar start).

### 3.4 Corrections `T: "c"` and cancels/errors `T: "x"` (S3)

- `c`: `S`, `x` exchange, `oi`/`op`/`os`/`oc` original id, price, size, conditions; `ci`/`cp`/`cs`/`cc` corrected id, price, size, conditions; `t`; `z`. Example: EEM, `oi` 52983525033527 → `ci` 52983525034326, price 39.1582 → 39.1809, size 440000, conditions `[" ","7"]`.
- `x`: `S`, `i` trade id, `x` exchange, `p`, `s`, `a` action (`"C"` cancel, `"E"` error), `t`, `z`. Example: GOOGL id 465, exchange `D`, 300 @ 105.31, action `C`.

### 3.5 Other channels (S3; not used by TradeDesk in this batch)

Trading status `T: "s"` (status and reason codes per tape; e.g. `H` Trading Halt with `T12`), LULD `T: "l"`, order imbalances `T: "i"` (`imbalances` channel). Status codes and reason codes are listed on S3; TradeDesk does not subscribe them yet (a halt is visible as silence in trades and quotes).

## 4. Historical REST (S4, S6, S7, S8, S9)

- Base URL `https://data.alpaca.markets/{version}` (S4); the stock endpoints are under `/v2/stocks/…`.
- Common query parameters (S6, S7): `symbols` (comma-separated, required), `start` and `end` (**inclusive**, RFC-3339 or `YYYY-MM-DD`; defaults: start = beginning of the current day "but at least 15 minutes ago if the user doesn't have real-time access for the feed"; end = now "if the user has a real-time access for the feed, otherwise 15 minutes before the current time"), `limit` (1–10,000, default 1,000; "applies to the total number of data points, not per symbol"; "The API may return less, even if there are more available data points … Always check the next_page_token"), `asof` (symbol-rename mapping; `-` skips it), `feed` (`sip` default, `iex`, `boats`, `otc`), `currency` (ISO 4217, default USD), `page_token`, `sort` (`asc` default, `desc`).
- "The returned results are sorted by symbol first then by trade timestamp" (S6); with several symbols one response may hold only one symbol until paging reaches the others.
- Responses: `{ "trades": { "<SYMBOL>": [ … ] }, "currency", "next_page_token": string | null }` (S6); `{ "bars": { "<SYMBOL>": [ … ] }, … }` (S7). The row objects carry the same short field names as the stream (S11 shows a historical/latest trade as `{"t","x","p","s","c","i","z"}` and a bar as `{"t","o","h","l","c","v","n","vw"}`).
- Bars (S7): `timeframe` `[1-59]Min`/`T`, `[1-23]Hour`/`H`, `1Day`/`1D`, `1Week`/`1W`, `[1,2,3,4,6,12]Month`/`M`; `adjustment` `raw` (default), `split`, `dividend`, `spin-off`, `all`.
- Latest quotes (S8) `GET /v2/stocks/quotes/latest?symbols=…&feed=…`: "Default: sip if the user has the unlimited subscription, otherwise iex"; feeds `delayed_sip`, `iex`, `otc`, `sip`, `boats`, `overnight`.
- Latest trades (S9): "Trades with any conditions that causes them to not update the bar price are excluded. For example a trade with condition I (odd lot) will never appear on this endpoint." The list is the FAQ table in §5.
- Meta (S10): `GET /v2/stocks/meta/conditions/{trade|quote}?tape={A|B|C}` maps condition codes to names; `GET /v2/stocks/meta/exchanges` maps exchange codes to names. TradeDesk does not call them at runtime; the condition rules it applies are the FAQ table (§5), captured here.
- Rate limit (S6–S9): response headers `X-RateLimit-Limit` (requests per minute), `X-RateLimit-Remaining`, `X-RateLimit-Reset` (UNIX epoch "when the remaining quota changes"); HTTP 429 "Too many requests … Use the X-RateLimit-... response headers". Other codes: 400 invalid parameter, 401 missing/invalid auth headers, 403 forbidden (S11: not authenticated, wrong credentials or insufficient permissions), 500 (retry later).
- Request id (S12): every response carries `X-Request-ID`; Alpaca asks for it in support requests.

## 5. Trade conditions and bar aggregation (S11 "How are bars aggregated?")

Minute and daily bars are aggregated from trades; the SIP timestamp is truncated to the minute (or to the New York day). Whether a trade updates the bar's **open/close**, **high/low** and **volume** depends on its conditions, its tape and the bar type. The table (minute-bar column `M`, 🟢 updates, 🟡 open/close only if first trade of the bar, 🔴 does not update):

| Code | Condition | Tape | Minute: open/close · high/low · volume | Daily differs? |
|---|---|---|---|---|
| (none) | Regular Sale | AB | 🟢 🟢 🟢 | |
| `@` | Regular Sale | CO | 🟢 🟢 🟢 | |
| `A` | Acquisition | C | 🟢 🟢 🟢 | |
| `B` | Average Price Trade | AB | 🔴 🔴 🟢 | |
| `B` | Bunched Trade | C | 🟢 🟢 🟢 | |
| `C` | Cash Sale | ABCO | 🔴 🔴 🟢 | |
| `D` | Distribution | C | 🟢 🟢 🟢 | |
| `E` | Automatic Execution | AB | 🟢 🟢 🟢 | |
| `F` | Intermarket Sweep | ABC | 🟢 🟢 🟢 | |
| `G` | Bunched Sold Trade | C | 🔴 🔴 🟢 | daily 🟡 🟢 🟢 |
| `H` | Price Variation Trade | ABC | 🔴 🔴 🟢 | |
| `I` | Odd Lot Trade | ABCO | 🔴 🔴 🟢 | |
| `K` | Rule 127 or Rule 155 | ABC | 🟢 🟢 🟢 | |
| `L` | Sold Last | ABC | 🟢 🟢 🟢 | |
| `M` | Market Center Official Close | ABC | 🔴 🔴 🔴 | |
| `N` | Next Day | ABCO | 🔴 🔴 🟢 | |
| `O` | Market Center Opening Trade | ABC | 🟢 🟢 🟢 | |
| `P` | Prior Reference Price | ABCO | 🔴 🔴 🟢 | daily 🟡 🟢 🟢 |
| `Q` | Market Center Official Open | ABC | 🔴 🔴 🔴 | |
| `R` | Seller | ABCO | 🔴 🔴 🟢 | |
| `T` | Extended Hours Trade | ABCO | 🟢 🟢 🟢 | daily 🔴 🔴 🟢 |
| `U` | Extended Trading Hours | ABCO | 🔴 🔴 🟢 | |
| `V` | Contingent Trade | ABC | 🔴 🔴 🟢 | |
| `W` | Average Price Trade | CO | 🔴 🔴 🟢 | |
| `X` | Cross Trade | ABC | 🟢 🟢 🟢 | |
| `Y` | Yellow Flag Regular Trade | C | 🟢 🟢 🟢 | |
| `Z` | Sold Out Of Sequence | ABC | 🔴 🔴 🟢 | daily 🟡 🟢 🟢 |
| `4` | Derivatively Priced | ABC | 🔴 🔴 🟢 | daily 🟡 🟢 🟢 |
| `5` | Market Center Reopening Trade | ABC | 🟢 🟢 🟢 | |
| `6` | Market Center Closing Trade | ABC | 🟢 🟢 🟢 | |
| `7` | Qualified Contingent Trade | ABC | 🔴 🔴 🟢 | |
| `9` | Corrected Consolidated Close | ABC | 🔴 🔴 🔴 | daily 🟢 🟢 🔴 |

Rules stated with the table: a trade with several conditions gets "the strictest rule"; "Volume is increased by the size of the trade if the update volume rule is 🟢"; "The trade count is increased by one if the update volume rule is 🟢"; VWAP counts a trade only when both high/low and volume are 🟢 ("this volume can be different from the 'normal' volume field of the bar"); a bar "is only emitted if none of its fields (open, high, low, close, volume) are 0". Longer bars are aggregated from minute/daily bars.

**TradeDesk's rule (server/desk/alpaca.mjs):**
- A trade whose conditions update **neither price nor volume** on a minute bar (`M`, `Q`, `9`) is not an execution the tape should count: it is **not emitted as a print**; it is counted per symbol and code in the source facts (`SCAP … summaryPrints`) and logged once per symbol and code. Nothing is dropped silently.
- A trade whose conditions update volume but **not the price** (`B` on tapes A/B, `C`, `G`, `H`, `I`, `N`, `P`, `R`, `U`, `V`, `W`, `Z`, `4`, `7`) is emitted as a **condition trade** (`TC` line, the raw codes in the condition field), so the tape shows it, the desk setting "Include condition trades" decides whether it counts in volume (default: included), and the desk's own bars may differ from Alpaca's for it (stated limit: the desk's bar rule is not the SIP bar rule).
- Every other trade is a regular print (`T` line, empty condition field). The raw condition codes, the exchange code and the tape are kept on every trade line (fields 15–17) and so in the recording.
- The tape is the first letter of the stock's SIP tape as given in `z`; a trade without `z` is treated by the strictest rule across tapes (`B` without a tape is read as Average Price, 🔴 price).

## 6. What the desk derives (TradeDesk's rules, not Alpaca facts)

- **Aggressor side: inferred by the quote rule.** The US consolidated tape carries no side (§3.1). For each trade the side is inferred from the latest quote **at or before the trade's timestamp** (a quote stamped at the same microsecond counts; TradeDesk's choice, not the strict-before variant some tools use) held for that symbol: price ≥ ask → buy (`B`), price ≤ bid → sell (`S`), inside the spread → unknown (`''`). A crossed quote (bid > ask), a locked quote traded at the locked price, no quote yet, a quote older than `settings.alpaca.sideQuoteMaxAgeS` (default 30 s) relative to the trade, or a quote stamped after the trade → unknown. The result is labelled **inferred** everywhere (capability row, source facts, the market's `sideBasis`, Session stats, the snapshot API) and is never mixed with Rithmic's exchange-stated side.
- **Trade id** on the desk = `<exchange code>:<i>` (ids repeat across exchanges, §3.1), used for corrections (`c` → `TR`) and cancels (`x` → `TX`); a corrected trade keeps its original id on the tape and the source maps the corrected id to it for a later cancel.
- **Quote sizes** are converted from round lots to shares (× 100) on the `BB` line (stated limit: a security whose round lot is not 100 shares is overstated).
- **Prices** are emitted as received; the market engine places them on its 0.01 grid (sub-penny prints are rounded to the cent).
- <a id="bar-cross-check"></a>**Bars** from the `bars` channel are a cross-check only: the source aggregates the trades it emitted by the same volume rule and logs a disagreement (`[desk] alpaca bar check …`); the desk's own bars from the tape are what the charts and the snapshot use. The provider minute volume is also sent as the desk's `MB` line, so Session stats can show "Exchange volume (minute bars)" beside the observed tape volume. When they differ, the log line and the facts (`barChecks.<SYMBOL>.last.why`) say what the desk can establish: the prints of that minute the condition rule excluded are counted separately (`desk.excluded`), and nothing else on the desk drops a delivered print, so prints the bar counts beyond the delivered and the excluded ones were never delivered by the stream. Observed on November 2, 2026 (`iex` feed): 8 of SPCX's 389 regular-hours minutes and 10 of SPY's differed, about 0.5 % and 0.3 % of the day's shares, the opening minute largest (SPCX 806 trades on the bar against 733 delivered, SPY 156 against 133, none excluded). On SPCX, whose IEX trade ids are a running count, the holes in the ids fall inside moments when delivery ran about 0.7 s or more late, apart from a desk restart and a stream reconnect at 17:40:21Z, and outside those two come with no reconnect ([measurement](handoff/2026-11-02-fix-alpaca-short-minute.md)). **The desk now fetches a short minute back** (`DeskService.repairShortMinute`, the source's `TS` line): 5 s after the bar, a `trades` request for that minute alone in its own history window, merged by trade id; waiting through a reconnect, asked once more on a partial answer, at most 60 per market per session; a failed or timed-out request is logged and leaves the history state alone. The provider's bar is nearly exact: every minute checked matched fetched rows by unique trade id, except SPCX 17:55Z, where it left out the minute's last two prints (stamped in its last 8 ms). Fixtures: `tests/fixtures/alpaca-open-minute-2026-11-02.json`, `alpaca-open-minute-missing-2026-11-02.json`.
- **Back-fill**: on every subscription and after a reconnect, `GET /v2/stocks/trades` from the session start (or the last tape time) to **now** (never later), paged with `next_page_token`; for each trade page the matching `GET /v2/stocks/quotes` window (the page's first trade minus the quote age … its last trade; at most 3 pages, then discarded) for the side inference; a print already emitted live keeps its live side (same trade id); rows after the request's end are dropped; a failed or aborted request ends with HTE code 1 (failed), an empty window with 7.
- **Stall watch**: the source expects some message within `stallMs` (default 90 s) while symbols are subscribed; after that it asks `GET /v2/stocks/quotes/latest` for one subscribed symbol and reconnects only if the REST quote is newer than the stream's last quote by more than that window (a quiet after-hours market is not a stall).
- **Rate limit**: TradeDesk caps itself at the plan's documented requests per minute (200 on `iex`, 10,000 on `sip`), reads `X-RateLimit-Remaining`/`-Reset` and waits on 429 until the reset.
