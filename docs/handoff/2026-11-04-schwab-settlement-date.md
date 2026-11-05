# November 4, 2026 — A Schwab future's settlement date (`fix/schwab-settlement-date`)

Found on the [evening checks](2026-11-04-schwab-evening-checks.md). High-risk class because it touches the provider connection: it installs on Kevin's decision.

## What you see

A Schwab future added, or a desk restarted, in the evening no longer shows yesterday's settlement under today's date. Its value shows with no date until Schwab changes it or 3 hours after the reopen, then with the right date. Rithmic, currency pairs and a future the desk already holds are unchanged.

## What changed

`server/desk/schwab.mjs`, `futureCloseDate`: a value first seen in the 3 hours after the session reopens stays undated, unless it changes. Schwab sends no date, and the desk can't tell whether the value is from before or after Schwab's change.

**Why 3 hours.** Rithmic's final settlement for `ES` came at 18:52, 19:23 and 18:20 CT on November 2, 3 and 4, and Schwab moved within a second of it on November 4. The latest of those is 2 h 23 m after a 17:00 CT reopen.

No replay code changes, so saved seek points are kept.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-futures.test.mjs` uses the recorded night of November 4: 7596.75 first seen at 17:30 CT is undated, the change to 7720.5 at 18:20 CT reads November 4, 7720.5 first seen at 19:00 CT is undated until 20:00 CT, and a future added to a running desk gets the same. The morning cases are unchanged.

## Limits

- **A right value can be undated for up to about an hour.** A future first seen after Schwab's change, say at 19:00 CT, has the right value and no date until 20:00 CT. Blank was chosen over a date that might be wrong.
- **A very late settlement.** If Schwab changes the value after those 3 hours, the old value carries the wrong date until it does. None of the three nights recorded came close, but that is only three nights.
- **Other products.** The final's time was read on `ES` and `6E`, and Schwab's change on `ES`, `6E` and `ZN`. The 3 hours count from each product's own reopen.

<a id="the-gamma-panel-that-night"></a>
## The gamma panel that night

Run at about 20:54 CT with the browser pane showing, on all dates and all strikes. The page held about 32 frames a second throughout.

| Chain size | `ES`, on `SPY` options | `SPY` | Net gamma |
|---|---|---|---|
| Standard | 56 ms | 57 ms | +23.57M |
| 400 days | 56 ms | 60 ms | −363.39M |
| All strikes | 65 ms | 60 ms | −1.47B |
| All strikes, hedging view | 54 ms | 62 ms | −1.47B |

The milliseconds are the longest freeze. `ES`'s price was moving and `SPY`'s was not. An earlier run with the pane hidden showed stalls of up to 36 seconds with no slow work recorded; that was the browser slowing a hidden page, so it was thrown out.

**Not covered:** option quotes moving, since the options market had closed; and the "Schwab did not answer" message on screen, since `ES` was on `SPY`.

## Desk checklist

1. After the install, in the evening: add a Schwab future before about 18:20 CT. Its settlement shows with no date, then the new value with today's date.
2. Add one the next morning: yesterday's date, as before.
