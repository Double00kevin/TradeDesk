# Can Schwab's Level 2 books give the stock heatmap and absorption for free? — research, October 31, 2026 (`docs/schwab-book-research`, docs only)

Research only, on Kevin's question of October 31 ("I do like the idea of that possible free middle path … we are just discovering at the moment, so dont actually build anything"). Nothing built; no desk change. Sources: the official Schwab Streamer API document in Kevin's Google Drive (`streamer-docs.md`, captured October 21 from the developer portal), the desk's own Schwab code and tests, and Friday October 30's recordings in the live store on the desk PC.

## 1. The answers, in plain words

**Streaming or REST?** Streaming. The books (`NYSE_BOOK`, `NASDAQ_BOOK`, `OPTIONS_BOOK`) are services of the WebSocket streamer, delivery type "Whole", which the document defines as "data is streamed as a whole unit to the client, in throttled mode". The REST market-data API has quotes, chains, history, movers and hours; it has no book endpoint. The document names no throttle rate and no level count.

**Does the documentation say enough to judge?** Yes for the shape, no for the quality. Each book message carries the symbol, a snapshot time, and bid and ask price levels; each level carries the price, the aggregate size, the market-maker count and the list of market makers (id, size, quote time; the desk reads the first three and ignores the list). The entitlement is the `level2Permissions` flag in the REST user-preference reply (`docs/SCHWAB_TRADER_API_REFERENCE.md` §8.9, line 947; the streamer document itself does not mention it). What the document does not say — how often a snapshot comes, how many levels, whose quotes are in it — the desk's own recordings answer (section 2).

**The surprise: the desk already subscribes these books and records them.** `server/desk/schwab.mjs` subscribes `NASDAQ_BOOK` and `NYSE_BOOK` for every watched symbol when the account's `level2Permissions` is true (lines 671 and 723 at connect, 838 for every symbol subscribed later), turns each snapshot into a book image (`'QI'`, line 757), and the engine already feeds those images to the price book behind the DOM and the heatmap (`server/desk/market.mjs`). Kevin's account has the permission (verified October 30), so Friday's recordings contain the books. The chart-side capability text ("TradeDesk does not subscribe them until userPreference shows that permission (not known yet)") is the pre-connection default; the live facts override it once the permission is seen. Not verified on screen: whether the SPY DOM and heatmap drew that book on Friday (nobody looked); the data path exists and is tested.

## 2. What Schwab actually delivers (Friday October 30, 10:00–11:00 CT, `runtime\live-store\2026-10-30\schwab\<symbol>\15.ndjson.gz`)

| Symbol (listing) | Snapshots | Levels per side (median) | Top-of-book size (median, bid / ask) and market makers at the top bid | Second bid level sits | Levels within $0.25 of the top, both sides | Total bid shares on the levels (median) |
|---|---|---|---|---|---|---|
| SPY (NYSE Arca) | 3,578 — one every 1.0 s | 15 / 15 | 166 / 105 shares, 1 market maker | **$1.73 away** | 2 | 1,146 |
| QQQ (Nasdaq) | 3,578 — one every 1.0 s | 8 / 9 | 480 / 265 shares, 4 market makers | $0.01 away | 11 | 3,325 |
| META (Nasdaq) | 3,566 | 13 / 13 | 43 / 98 shares, 1 | $0.04 away | 7 | 845 |
| NCPL (penny stock) | 2,539 | 9 / 9 | 1,500 / 1,312 shares, 3 | $0.01 away | 18 | 10,622 |

Same picture for SPY at 14:00–15:00 CT (hour 19 UTC): 15 levels, second level $1.95 away. Snapshot interval: median 1,004 ms, longest gap 4 s (12 s for the thin NCPL) — throttled, as the "Whole" delivery type says; the rate — one a second — is the desk's measurement, not something the document states.

Reading: this is a **single exchange's displayed book, by price, at most 15 levels, once a second**, not the market-wide depth. For a Nasdaq-listed name (QQQ, META) the Nasdaq book is dense near the top — a usable heatmap, thin in size compared with the real market. For SPY the kept book is nearly empty near the top (two levels within a dollar), which does not describe SPY's liquidity at all.

**Why SPY looks so bad, and the cheap fix.** The desk keeps whichever venue (`NYSE_BOOK` or `NASDAQ_BOOK`) delivers the first non-empty snapshot for a symbol and drops the other from then on (`schwab.mjs` line 757–762). For SPY that was evidently the thinner venue (the desk does not record which). Two small improvements are possible without any new data: keep the denser venue, or merge both venues per price (sum the sizes). Either is a bounded change in one file plus the test that already covers the venue rule.

## 3. What this buys for each stock feature

| Feature | Needs (capability matrix) | With Schwab's books | Verdict |
|---|---|---|---|
| DOM | depth | one-second, ≤ 15-level, one-venue book | works today for Nasdaq-listed names, labelled "limited" by the desk (a snapshot book, not event-by-event); SPY needs the venue fix |
| Heatmap | depth | same | same — a coarse heatmap (1 s columns, one venue), honest if labelled |
| Absorption signal | trades + side + depth | Schwab has no trades; Alpaca has no book | **only on a chart that merges Alpaca's trades with Schwab's book** — the "one chart, two lines" item, not built |
| Iceberg signal | market by order + order ids + trades | Schwab's book is by price with market-maker counts, not by order | **no** — stays Databento-only |
| Market by order / queue | mbo | no | no |

The absorption row is the real prize and the real work: today a market has one source, so a Schwab market has the book but no trades and an Alpaca market has the trades but no book. Joining them means a stock market that takes trades, quotes and bars from Alpaca and book images from Schwab, with provenance kept per line and the capability matrix saying exactly that. It is a product change (a new PROJECT row), Kevin's call; nothing here is built.

## 4. What was not verified

- The DOM / heatmap on screen for a Schwab market (the data arrives and the engine path is tested; nobody opened the panel on Friday).
- Whether Schwab's `OPTIONS_BOOK` is useful for anything (not looked at).
- Which venue the desk kept for each symbol (not recorded; inferred for SPY from the level gaps).
- The Nasdaq book's size scale against the real market (Schwab aggregates market-maker quotes; the medians above are what arrived, nothing more).

## 5. Checks actually run

- `docs/handoff` read of the official streamer document in Drive (file `streamer-docs.md`, 62,269 characters; the "Delivery Types" table and the "4. BOOK Services" section).
- `server/desk/schwab.mjs` lines 254–261, 466–475, 573, 592, 671, 723, 757–762; `src/core/capabilities.mjs` 40–56, 108–119, 194–210; `tests/desk-schwab-capabilities.test.mjs` 393–416 (the book-snapshot test).
- Friday's recordings parsed on the desk PC: record types per hour (SPY hour 15: BB 6,901, LP 3,427, TV 3,576, QI 3,578, MB 60, LO 8), the book statistics above (scratch script, not kept).
- The running desk (read-only): the SPY snapshot's book section reads `unavailable / awaiting-image` on Saturday (no snapshots come outside market hours).
- No live test is possible before Monday; no code was written.

## 6. Possible paths (for the discussion with Kevin; none chosen)

1. **Do nothing new:** Nasdaq-listed names already have a coarse DOM / heatmap from Schwab; SPY's is poor.
2. **Venue fix (small, free):** keep the denser venue or merge both per price; label the heatmap "Schwab book, one exchange, 1 s snapshots". Makes SPY usable; absorption still off.
3. **Merged stock market (medium, free in data, a new row):** Alpaca trades + Schwab book on one chart → absorption on for stocks, labelled with both provenances. Iceberg stays off.
4. **Databento (about $200 a month, a new bridge):** Nasdaq market by order → iceberg and a real depth picture, Nasdaq executions only.
