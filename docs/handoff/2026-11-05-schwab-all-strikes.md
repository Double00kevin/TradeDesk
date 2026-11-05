# November 5, 2026 — All strikes on `$SPX` and `$NDX` (`fix/schwab-all-strikes`)

Found on the [gamma panel check](#the-gamma-panel-with-option-quotes-moving) below. High-risk class because it touches the provider connection. Kevin said to install it, and it [went in at 11:05 CT](#after-the-install).

## What you see

With `ES` on `$SPX` options, "Chain: all strikes, 45 days" in the gamma panel now shows the whole chain, where it used to read "Schwab did not answer $SPX with all strikes, 45 days (http-502); showing the standard chain." The same should go for `$NDX`, not seen yet because `NQ` stays on `QQQ` until `$NDX` passes the open-interest rule, as designed. Nothing else on the desk changes: levels, the chart, alerts and recordings keep the standard chain.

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
- **Real replies:** the counts above, through the desk's own read-only request, before the install. The new code's exact request, with the underlying quote, was seen answered after it.

## Limits

- **`$NDX` not seen on this code.** `NQ` stays on `QQQ` until `$NDX` passes the open-interest rule. Its calls and puts were seen answered separately, 6,520 contracts each.
- **One day's measurement.** Schwab's refusal and its answers were measured today only. If it ever refuses a side, the panel falls back to the standard chain with the same message, and that now applies to `SPY`, `QQQ` and `META` too, which used to take one request.
- **Two replies.** Calls and puts are asked for at the same moment, but how far apart Schwab priced them was not measured. The chain is then up to 5 minutes old, like every wider chain.
- **The replies' other side was not read directly.** The look request returns only counts. A one-sided reply counts half the chain, and the join takes only the asked-for side from each.

## After the install

Installed November 5 at 11:05 CT, during the session, merge `1285810`. `ES`'s recording has a hole of 8.8 s, 17:05:41.836 to 17:05:50.632 UTC. `Rithmic` and `Schwab` reconnected, and the recorder shows 0 failures. Whether that hole's trades were back-filled was not checked.

Checked on the desk with the browser pane showing:

- **`ES` on `$SPX`:** 14,488 contracts in use, 7,244 a side, on 29 dates, with no refusal message and the wider-chain note showing.
- **A separate calculation from the raw chain** (gamma × open interest × multiplier × spot² × 0.01, calls plus, puts minus, spot 7424.33) matched the panel: calls +78.62B, puts −170.13B, net −91.52B.
- **`SPY`:** 5,532 contracts, no refusal.

| All dates, all strikes | `ES`, 14,488 contracts | `SPY`, 5,532 contracts |
|---|---|---|
| Chain arriving, longest freeze | 187 ms | 82 ms |
| Normal view, other freezes over 50 ms, in 15 s | none | none |
| Hedging view, longest freeze, in 15 s | 239 ms | 73 ms |
| Hedging view, share of the time busy | 59% | 4% |

My estimate before the install, 120 ms at a time in the hedging view, was too low: it averaged about 155 ms. The [next fix](2026-11-05-gamma-hedging-held.md) addresses that.

Seen but not explained: after the restart `ES`'s panel read "Loading gamma…" for between 23 and 38 seconds.
