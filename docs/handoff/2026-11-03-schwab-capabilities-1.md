# November 3, 2026 — Schwab market data, first batch (`feat/schwab-capabilities-1`)

Kevin: fully use the Schwab REST and streaming market-data APIs, nothing else ([decision](../../DECISIONS.md#nov3-rithmic-and-schwab-only)).

## What you see

- **Instrument dialog (ⓘ on a stock, from the instrument picker or the scanner):** new sections from Schwab: Instrument, Company, Regular session, Extended hours, Quote, Fundamentals, Company fundamentals, ETF indicative value. A section Schwab did not send is left out.
- **Scanner → Movers:** streamed and refreshed every 5 seconds while the dialog is open. New choices: all-day or the last 1, 5, 10, 30 or 60 minutes; the sort "Avg % volume"; the indexes `INDEX_ALL` and `OTCBB`; and option movers (all, calls, puts). New columns: volume in the window, trades, market share. If the stream has sent nothing, it falls back to the REST list, except "Avg % volume", which exists on the stream only and shows an empty table with the reason. An empty list the stream did send empties the table and hides "Scan these". A line above the table says where the rows came from and when, and says so if the stream stops.
- **Gamma panel → Option book:** one option's level 2 book with its participants, refreshed every 2 seconds while the dialog is open. Choose from the 10 strikes nearest the price on the next 3 expiries that have not expired. Schwab option chains only.
- **Instrument picker:** a nine-character CUSIP finds its instrument, or runs a name search if it finds nothing. A ticker-like term now searches by symbol and by name, with the exact ticker first. Before, it searched descriptions only, so SPY listed Spyglass Pharma.

## What changed

- `server/desk/schwab.mjs`: `findInstruments`, `quoteDetails` (every quote node, `indicative=true`), `instrumentFundamental`, `instrumentByCusip`, `normaliseDetails`, `screenerKey`, `screenerRecord`, `optionBook`, and `onDemand`: a stream key subscribed when asked for and dropped 60 seconds after the last ask, subscribed again after a reconnect.
- `server/desk/service.mjs`: requests `schwab-details`, `schwab-screener`, `schwab-option-book`.
- `src/desk/instrument-info.ts`, `src/desk/context.ts`, `src/desk/panels/scanner-panels.ts`, `src/desk/panels/gamma-panel.ts`, `src/core/gex.mjs` (`optionBookChoices`): the screens above.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-market-data.test.mjs` uses hand-worked values built from the field names in `docs/SCHWAB_TRADER_API_REFERENCE.md`. Two tests in `tests/desk-schwab-capabilities.test.mjs` run streamed movers over the test harness's stream: a dropped connection, and a key released after a reconnect. The movers fallback and the option list are tested as functions. The dialogs themselves are not driven by a test: they get the live look below.

## Limits

- **Not yet seen on real Schwab data.** The screener and options-book formats come from Schwab's documentation only. They need a live look after install. The documentation does not say whether the movers' percent change is a percent or a fraction: the checklist compares it with the quote's own percent change. Schwab's account may not include the option book; the dialog then says so or shows no levels.
- Nothing here is recorded: these are views of the moment, not history.
- **Not in this batch:** forex quotes (`LEVELONE_FOREX`), futures quotes and charts through Schwab (`LEVELONE_FUTURES`, `CHART_FUTURES`), other price-history bar sizes, and wider chain requests.

## Desk checklist

1. ⓘ on SPY shows the Schwab sections, with the ETF indicative value if Schwab sends one.
2. Scanner → Movers on `$SPX`, sorted by volume over 5 minutes, shows rows that refresh.
3. Scanner → Movers on `OPTION_CALL` shows option symbols.
4. Gamma panel on QQQ → Option book shows levels and participants, or says the account lacks them.
5. For a mover, Change % equals Net Percent Change in that symbol's ⓘ Quote section.
