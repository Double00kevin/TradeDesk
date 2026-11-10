# November 3, 2026 — A look at what Schwab really sends (`feat/schwab-look`)

The first batch was built from Schwab's documentation and real data disproved parts of it ([report](2026-11-03-schwab-movers-real-data.md)). The remaining services are forex quotes, futures quotes and charts through Schwab, other bar sizes and wider option chains. This small step lets the desk ask Schwab for them and report the raw reply, so those screens are built from what Schwab sends.

## What you see

- **Movers from the REST list:** the line above the table now says the list came back in the same order for every sort and window tried on November 3.
- **Nothing else.** The new request has no screen.

## What changed

- `server/desk/schwab.mjs`: `look` reads one raw quote, one search, one stream record (`LEVELONE_FUTURES`, `LEVELONE_FOREX`, `CHART_FUTURES`), the size of a price history, or the size of an option chain. The symbol is checked against a pattern, and the stream name and every parameter against fixed lists. Stream keys drop 60 seconds after the last ask, like the movers. A stream look also returns Schwab's answer to that key's request (0 or 26 to 29 means accepted) and any other key that service sent while the look waited, so a quiet market can be told from a refusal.
- `server/desk/service.mjs`: the request `schwab-look`.
- `src/desk/panels/scanner-panels.ts`: the movers line.

Market data only, through the desk's own connection. Nothing is shown, recorded or fed to a market, and no account service can be asked for.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-market-data.test.mjs` covers each kind of look and the refusals, and that a look produces no line for a market. `tests/desk-schwab-capabilities.test.mjs` runs looks through the real connection and the service, against the test harness's stand-in for Schwab.

## Limits

- No real replies yet: reading them is the point of installing this.
- Whether the account gets futures and forex data at all is not known.
- A symbol with a space goes to Schwab with `+`, as name searches do. Whether `/quotes` takes that for option symbols is not tested.

## Desk checklist

1. Forex, futures, bar sizes and chains each answer the look, or say why not.
2. Rithmic, the charts and the recording are unaffected.
