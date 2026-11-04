# November 4, 2026 — A pair's open and close at once (`fix/schwab-pair-first-quote`)

Found on the live check of [currency pairs](2026-11-04-schwab-forex.md). High-risk class only because it touches the provider connection: it installs on Kevin's decision.

## What you see

A currency pair has its real open and previous close the moment it is added, or the moment the desk restarts. Before, a pair added while another Schwab request was running had neither for up to a minute: the open read the first price the desk saw, and the close was blank.

## What changed

`server/desk/schwab.mjs`: `subPair` already holds Schwab's reply for the pair, and now uses it as the first quote (`pairQuote`), so it no longer depends on a poll being free. No replay code changes, so saved seek points are kept.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-forex.test.mjs` adds a pair with a poll out and checks the lines, the market and that Schwab is asked once.

**Seen on the desk before the fix:** `EUR/USD` and `GBP/USD`, added with others at 09:31 CT, had no close for up to a minute, and their open read the first price. `USD/JPY`, added at the same time, had both, so it came down to timing.

## Settlement dates: what the recordings show so far

Read at 12:05 CT on November 4. Schwab's `ES` carried 7596.75 and `6E` carried 1.1209, both dated November 3, the same value and date as Rithmic's settlement of that day. So the value and date are right during a session.

**Not yet known: when Schwab changes it.** The desk's Schwab futures were added at 21:14 CT on November 3, after that day's change. Rithmic's preliminary settlements came at 15:00 CT for `ES` and 14:00 CT for `6E`, before the desk's regular close for `6E` of 15:00 CT. If Schwab changes `6E` at 14:00, the desk would date it November 3 until the evening. Today's recording answers this after about 16:00 CT.

## Limits

- **Unchanged:** a pair's chart empties on a desk restart (Kevin, November 4: not now).

## Desk checklist

1. Restart: `EUR/USD` and `USD/JPY` have their open and close straight away.
2. Add a pair: the same.
