# November 3, 2026 — Schwab market data, first batch (`feat/schwab-capabilities-1`)

Kevin: fully use the Schwab REST and streaming market-data APIs, nothing else ([decision](../../DECISIONS.md#nov3-rithmic-and-schwab-only)).

## What you see

- **Instrument dialog (ⓘ on a stock, from the instrument picker or the scanner):** new sections from Schwab: Company, Regular session, Extended hours, Quote, Fundamentals, Company fundamentals, ETF indicative value. A section Schwab did not send is left out.
- **Scanner → Movers:** streamed and refreshed every 5 seconds while the dialog is open. New choices: all-day or the last 1, 5, 10, 30 or 60 minutes; the sort "Avg % volume"; the indexes `INDEX_ALL` and `OTCBB`; and option movers (all, calls, puts). New columns: volume in the window, trades, market share. If the stream has nothing, it falls back to the REST list and the title gives its time.
- **Gamma panel → Option book:** one option's level 2 book with its participants, refreshed every 2 seconds while the dialog is open. Choose from the near-the-money contracts of the chain.
- **Instrument picker:** a nine-character CUSIP finds its instrument.

## What changed

- `server/desk/schwab.mjs`: `quoteDetails` (every quote node, `indicative=true`), `instrumentFundamental`, `instrumentByCusip`, `normaliseDetails`, `screenerKey`, `screenerRecord`, `optionBook`, and `onDemand`: a stream key subscribed when asked for and dropped 60 seconds after the last ask, subscribed again after a reconnect.
- `server/desk/service.mjs`: requests `schwab-details`, `schwab-screener`, `schwab-option-book`.
- `src/desk/instrument-info.ts`, `src/desk/panels/scanner-panels.ts`, `src/desk/panels/gamma-panel.ts`: the screens above.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-market-data.test.mjs` uses hand-worked values built from the field names in `docs/SCHWAB_TRADER_API_REFERENCE.md`. One test in `tests/desk-schwab-capabilities.test.mjs` runs streamed movers over the test harness's stream, including a dropped connection.

## Limits

- **Not yet seen on real Schwab data.** The screener and options-book formats come from Schwab's documentation only. They need a live look after install. Schwab's account may not include the option book; the dialog then says so or shows no levels.
- Nothing here is recorded: these are views of the moment, not history.
- **Not in this batch:** forex quotes (`LEVELONE_FOREX`), futures quotes and charts through Schwab (`LEVELONE_FUTURES`, `CHART_FUTURES`), other price-history bar sizes, and wider chain requests.

## Desk checklist

1. ⓘ on SPY shows the Schwab sections, with the ETF indicative value if Schwab sends one.
2. Scanner → Movers on `$SPX`, sorted by volume over 5 minutes, shows rows that refresh.
3. Scanner → Movers on `OPTION_CALL` shows option symbols.
4. Gamma panel on QQQ → Option book shows levels and participants, or says the account lacks them.
