# November 3, 2026 — What Schwab really sends: futures, forex, bar sizes, chains

Measured through the desk's `schwab-look` request (PR #141) between 14:32 and 14:36 CT, in market hours. One afternoon, on the symbols named. Not recorded anywhere else.

## Futures

- **Real time, on this account.** REST quotes answered for `/ES`, `/ESZ26`, `/NQZ26`, `/CLZ26`, `/GCZ26` and `/6EZ26` with `realtime: true`. A root resolves to the front contract: `/ES` came back as `/ESZ26`.
- **Against Rithmic on the desk, four readings 1.5 seconds apart.** ES last was the same in all four (7594.75, 7594.25, 7594.25, 7594.00), with a quote age near 300 ms. ES volume read 1.38 M on both. NQ last was within a tick or two, and NQ volume was 582,841 on Schwab against 582.2 K on Rithmic.
- **Stream.** `LEVELONE_FUTURES` and `CHART_FUTURES` were accepted (code 0) and answered at once, for a contract and for a root. All 41 level 1 fields came, in the documented order, plus `delayed` and `assetMainType`. Tick, point value, product and expiry are in the record. `CHART_FUTURES` came in the documented order, one bar a minute with volume, plus `seq`.
- **Reference.** Multiplier (`/ES` 50, `/CL` 1000, `/6E` 125000), tick (`/ES` 0.25, `/CL` 0.01, `/GC` 0.1, `/6E` 0.00005), price format, settlement and expiry.
- **Search.** `/ES.*` by symbol found 28 contracts and `/GC.*` found 34, with the symbol written `/ESZ31:XCME`, which the quote request does not use. The desk's picker filters them out today. A plain `/ES` or `/ESZ26` by symbol found nothing.
- **Not available.** Individual trades and a book: the service list has neither for futures. Option chains: `/chains` refused `/ES` and `/ESZ26` (http-400). The desk's futures options stream is separate.

## Forex

- **Real time quotes, no history.** `EUR/USD`, `USD/JPY` and `GBP/USD` answered with `realtime: true` and a quote age under a second. `LEVELONE_FOREX` was accepted and answered. `/pricehistory` returned nothing for `EUR/USD` at 1 minute, 5 minutes and daily (`empty: true`).
- **No volume.** Total volume is 0. Sizes are in the millions.
- **The stream's fields are unreliable.** For `EUR/USD`, stream field 12 (close) read 1.1599 with REST `closePrice` at 1.11873, so the stream's net change read -0.0407 against +0.00056 on REST, and its percent change read 0. Digits read 2 and status read `Unknown`. REST's 52-week high and low equal the day's high and low, so they are not 52 weeks.
- **Search.** `EUR/USD` by symbol finds it, and `EUR/.*` found 47 pairs, some with a `#`. `.*/USD` also listed `$BTC/USD`, `$LINK/USD` and `$SOL/USD` as indexes; those were not sampled.

## Bar sizes

How far back the reply reached, asking for a year or more.

| Bar | SPY | `/ESZ26` | `$SPX` |
|---|---|---|---|
| 1 minute | Sep 22, 39,390 bars | Sep 23, 40,000 bars | Sep 17, 13,939 bars |
| 5 minutes | Apr 16, 39,868 bars | Apr 14, 40,000 bars | Feb 17, 15,193 bars |
| 10, 15, 30 minutes | Feb 17 | not sampled | not sampled |
| Daily | Jan 29 1993, 8,499 bars | 20 years asked, all there | 20 years asked, all there |
| Weekly, monthly | 20 years asked, all there | not sampled | not sampled |

`/ESZ26` stopped at exactly 40,000 bars at both 1 and 5 minutes, which looks like a limit on one reply. A bar size outside the documented list (2 minutes) is refused with http-400. `$SPX` has no volume.

## Option chains

| Request | Contracts | Expiries | Strikes |
|---|---|---|---|
| SPY, 80 strikes, 45 days (what the desk asks today) | 2,620 | 17 | 635 to 835 |
| SPY, 80 strikes, about 400 days | 4,700 | 30 | 555 to 950 |
| SPY, 200 strikes, 45 days | 5,026 | 17 | 475 to 990 |
| SPY, all strikes, 45 days | 5,500 | 17 | 150 to 1000 |
| SPY, no limits | failed, http-502 | | |
| QQQ, 80 strikes, about 400 days | 4,380 | 28 | 490 to 905 |
| `$SPX`, 80 strikes, 45 days | 5,010 | 30 | 3800 to 10000 |
| `$SPX`, 200 strikes, 45 days | failed, http-502 | | |

- The reply has a field `isChainTruncated`, missing from the reference, and the desk does not read it. Its value was not captured, because the look reported names only. Whether the desk's own chains are ever cut short is not known yet.
- `ANALYTICAL` answered for AAPL (240 contracts). Spread strategies were left out of the look on purpose.
- Contract fields not in the reference: `high52Week`, `low52Week`, `breakEven`, `ssid`, `mini`, `pennyPilot`, among others.

## What this means for the build

- Futures can be a Schwab market with quotes, one-minute bars and deep history, without footprint, delta or a book. Tick and point value come from Schwab itself. Rithmic stays the better feed where both exist.
- Forex can only be live quotes. A chart would start empty and build only from what the desk records, and the forex close must come from REST.
- Bigger bar sizes reach much further back than one-minute bars.
- Wider chains are possible but must stay under the size where Schwab fails.

## Other symbols with a slash

- **Class shares are stocks written with a slash.** `BRK/B` and `BF/B` answered as `EQUITY` at 557.07 and 28.95, and `BRK.B` is an invalid symbol at Schwab. The desk has never been able to add these as markets: its stock symbol check refuses a slash. They need fixing with futures and pairs as markets.
- **Search by the full name works.** `/ESZ26.*` found `/ESZ26:XCME`. `EUR/USD.*` found `EUR/USD` and `EUR/USD#`; what the `#` means is not known. `$BTC/USD` and `$SOL/USD` are listed by search but have no quote (`invalidSymbols`).
- **A search with no wildcard or a plain ticker by symbol is refused or empty:** `SPY` by `symbol-regex` gave http-400 in this test, while `BRK/B` and `EUR/USD` answered.
