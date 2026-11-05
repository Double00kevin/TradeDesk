# November 5, 2026 — All strikes on `$SPX` and `$NDX` (`fix/schwab-all-strikes`)

Found on the [gamma panel check](#the-gamma-panel-with-option-quotes-moving) below. High-risk class because it touches the provider connection: it installs on Kevin's decision.

## What you see

With `ES` on `$SPX` options, "Chain: all strikes, 45 days" in the gamma panel should now show the whole chain, where it used to read "Schwab did not answer $SPX with all strikes, 45 days (http-502); showing the standard chain." The same goes for `$NDX`. `NQ` stays on `QQQ` until `$NDX` passes the open-interest rule, as designed. Nothing else on the desk changes: levels, the chart, alerts and recordings keep the standard chain.

## What changed

`server/desk/schwab.mjs`: `chainSized` asks for all strikes in two requests, calls and puts, and `mergeChainSides` joins them. This applies to every symbol, so `SPY` also takes two requests for this one setting. If either side fails or has no contracts the whole answer fails, the panel says so and keeps the standard chain, because one side alone would give a wrong net gamma.

## What Schwab answered, November 5, about 10:05 CT

| Request, all strikes | `$SPX` | `$NDX` |
|---|---|---|
| Whole chain, 45 days | failed, http-502 | failed, http-502 |
| Calls only, 45 days | 7,244 contracts, 3.9 s | 6,520 contracts, 3.9 s |
| Puts only, 45 days | 7,244 contracts, 3.8 s | 6,520 contracts, 3.8 s |
| Today to 7 days | 3,092 | 4,748 |
| 8 to 14 days | 2,226 | 2,286 |
| 15 to 30 days | 5,830 | not asked |
| 31 to 45 days | 3,340 | not asked |

`$SPX`'s four date ranges add up to 14,488, the same as calls plus puts, a separate way of confirming nothing is missing. None read as cut short.

Sent at the same moment, as the code does, calls and puts answered 4 times out of 4 at about 10:16 CT, in 3.5 to 4.6 seconds for both.

The new code also splits the symbols that already work as one request, so those were tried too, at about 10:26 CT. Each side counts exactly half the whole chain, on the same dates:

| All strikes, 45 days | `SPY` | `QQQ` | `META` |
|---|---|---|---|
| Whole chain | 5,532 | 5,270 | 3,714 |
| Calls, and puts | 2,766 each | 2,635 each | 1,857 each |
| Both, sent together | 1.6 s | 1.7 s | 1.3 s |

## The gamma panel with option quotes moving

Run from 10:00:50 to 10:03:16 CT with the browser pane showing, on all dates and all strikes, at 86 to 155 frames a second. Each setting had about 12 seconds, so these are short samples. This is the check [left open on November 4](2026-11-04-schwab-settlement-date.md#the-gamma-panel-that-night), and it was run on the code before this fix.

| Chain size | `ES`, on `$SPX` | `NQ`, on `QQQ` | `SPY` |
|---|---|---|---|
| Standard | 53 ms, net −74.50B | none over 50 ms, net −6.28B | 118 ms, net −13.87B |
| 400 days | 140 ms, net −91.27B | 70 ms, net −7.93B | 97 ms, net −15.60B |
| All strikes | 64 ms, refused, standard chain shown | 88 ms, net −5.61B | 104 ms, net −14.50B |
| All strikes, hedging view | 78 ms, refused, standard chain shown | 61 ms | 101 ms |

The milliseconds are the longest freeze. `SPY`'s live option quotes kept arriving through the run, by their timestamps. The refusal message was read on screen for `ES`, about 14 seconds after choosing the setting. `NQ`'s panel read "$NDX chain has open interest on only 66 of 160 selected contracts", which is why it stayed on `QQQ`.

## Checks run

- **Focused tests:** `tests/desk-schwab-capabilities.test.mjs`, including a new test where a fake Schwab refuses the whole chain and answers each side, through the panel's real request path. It fails on the previous code.
- **Real replies:** the counts above, through the desk's own read-only request. They were not run through the new code, since the desk has not been restarted with it. That read-only request also leaves out the underlying quote, which the new code asks for on both sides, so that exact request has not been seen answered.

## Limits

- **How heavy it is, not seen on the desk yet.** The panel redraws on every price change, in the same process as the rest of the desk window. Real timing in a second run today on `$SPX`'s 400-day chain, 8,192 contracts in use, with the timer started before the setting changed: the chain arriving froze the window for 109 ms at worst, and the hedging view for 68 ms at a time, about 14% of the time. The table above read 140 ms on the same chain. All strikes has 1.8 times as many contracts, so about 200 to 250 ms and 120 ms if the cost grows in step. That is an estimate. A made-up chain with data on every contract took far longer in the reviewer's run, while tests were running: 0.74 s per price change in the hedging view and 1.95 s when the chain arrives. The live check after install settles it. The setting is saved, so it comes back when the panel reopens, and changing it undoes the load.
- **One day's measurement.** Schwab's refusal and its answers were measured today only. If it ever refuses a side, the panel falls back to the standard chain with the same message, and that now applies to `SPY`, `QQQ` and `META` too, which used to take one request.
- **Two replies.** Calls and puts are asked for at the same moment, but how far apart Schwab priced them was not measured. The chain is then up to 5 minutes old, like every wider chain.
- **The replies' other side was not read directly.** The look request returns only counts. A one-sided reply counts half the chain, and the join takes only the asked-for side from each.

## Desk checklist

1. In market hours, with `ES` showing `$SPX`, put the gamma panel on All dates, All strikes and "Chain: all strikes, 45 days". It should show about 14,500 contracts with no refusal message.
2. Time the moment that chain arrives, then the hedging view while `ES` is moving. The window should stay usable.
3. Put `SPY` on the same settings. It should show about 5,500 contracts with no refusal message, as it did before.
