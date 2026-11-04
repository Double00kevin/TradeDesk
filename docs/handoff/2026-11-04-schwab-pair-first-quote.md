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

Read at 12:05 CT on November 4. Schwab's `ES` carried 7596.75 and `6E` carried 1.1209, both dated November 3, the same value and date as Rithmic's preliminary settlement of that day. So the value and date are right during a session.

**Not yet known: when Schwab changes it.** The desk's Schwab futures were added around 21:15 CT on November 3, after that day's change. Rithmic's preliminary settlements came at 15:00:22 CT for `ES` and 14:00:16 CT for `6E`, and the desk's regular close for both is 15:00 CT. So `ES` looks safe. If Schwab changes `6E` at 14:00, the desk would date November 4's settlement November 3, and keep that date until the value next changes, about a day: a date is only worked out again when the value changes or the date is blank. Today's recording answers this after about 16:00 CT, and any code change belongs to that check, not this batch.

## Limits

- **"At once" means when Schwab answered.** If that request fails, a poll is asked for, and if one is running the open and close wait for the next minute's refresh.
- **Only the first quote is faster.** Later changes to the open and close, such as at the 17:00 New York roll, still arrive up to a minute late.
- **Adding a pair the desk already holds** (after the Schwab connection itself restarts, or re-adding a refused one) can write Schwab's reply over newer stream prices: one older midpoint on the tape, and an older bid or ask until it next changes. The same happened before this batch. Not fixed.
- **Unchanged:** a pair's chart empties on a desk restart (Kevin, November 4: not now).

## Desk checklist

1. Restart: `EUR/USD` and `USD/JPY` have their open and close straight away.
2. Add a pair: the same.
