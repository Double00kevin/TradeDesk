# November 4, 2026 — A Schwab future's settlement date (`fix/schwab-settlement-date`)

Found on the [evening checks](2026-11-04-schwab-evening-checks.md). High-risk class because it touches the provider connection: it installs on Kevin's decision. Installed November 4 at 21:56 CT.

## What you see

A Schwab future added, or a desk restarted, in the evening no longer shows yesterday's settlement under today's date. Its value has no date until Schwab changes it or 3 hours after the reopen, then has the right date. While it has no date, the DOM's change from the close is blank, since the desk does not use a settlement it can't date; its footer can read "prior close —", or the previous session's last trade if those prints are loaded. A currency pair added from 16:00 New York until 5 minutes after Schwab's hour-long pause gets the same treatment. Rithmic, and a future the desk already holds, are unchanged.

## What changed

`server/desk/schwab.mjs`, `futureCloseDate`: a value first seen in the 3 hours after a future's session reopens stays undated unless it changes, or the same for a pair up to 65 minutes after the roll. Schwab sends no date, and the desk can't tell whether the value is from before or after Schwab's change. Dating needs a quote to arrive, so a market with no quotes stays undated until one does.

**Why 3 hours.** Schwab moved within a second of Rithmic's final settlement on November 4, the one evening watched. Rithmic's final for `ES` came at these times, every weeknight recorded from October 12 to November 4:

| Night | Final for `ES`, CT |
|---|---|
| October 21 | 18:13:42 |
| October 22 | 18:10:38 |
| October 26 | 18:07:26 |
| October 27 | 18:30:50 |
| October 29 | 18:13:30 |
| November 2 | 18:52:09 |
| November 3 | 19:22:59 |
| November 4 | 18:20:36 |

`6E` followed within about 2 minutes, reaching 19:24:49 CT, about 2 h 25 m after a 17:00 CT reopen. So 3 hours leaves about 35 minutes to spare. Nights with recording gaps can't be counted, and on the three Fridays recorded no final came that evening: it first appeared on the Sunday. Schwab's own Friday change has not been watched.

No replay code changes, so saved seek points are kept.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-futures.test.mjs` uses the recorded night of November 4: 7596.75 first seen at 17:30 CT is undated, the change to 7720.5 at 18:20 CT reads November 4, 7720.5 first seen at 19:00 CT is undated until 20:00 CT, and a future added to a running desk gets the same. The morning cases are unchanged.

## Limits

- **A right value can be undated for up to 3 hours.** A future first seen after Schwab's change has the right value and no date until 3 hours after the reopen: from 19:00 CT that is 1 hour, and at the Sunday 17:00 CT open, when no final is pending, the full 3. Grains reopen at 19:00 CT, so theirs ends at 22:00 CT. Blank was chosen over a date that might be wrong.
- **A very late settlement.** If Schwab changes the value after those 3 hours, the old value carries the wrong date until it does. No final on record came that late, but that is eight nights, with about 35 minutes to spare on the latest.
- **Other products.** The final's time was read on `ES` and `6E`, and Schwab's change on `ES`, `6E` and `ZN`. The 3 hours count from each product's own reopen.
- **The scanner** still uses the value whatever its date, so its change and prior settle read Schwab's older figure until Schwab changes it, the same as a running desk.
- **A pair's window rests on one day.** Schwab's pause was seen on November 4 only, not on a Sunday or Friday, and not across a clock change. Its new close was first seen 35 seconds after the pause, on the desk's once-a-minute poll, so the window runs 5 minutes past the pause. If Schwab took longer, the old close would carry today's date until it changes.

<a id="the-gamma-panel-that-night"></a>
## The gamma panel that night

Run at about 20:54 CT with the browser pane showing, on all dates and all strikes. The page held about 32 frames a second throughout.

| Chain size | `ES`, on `SPY` options | `SPY` | Net gamma |
|---|---|---|---|
| Standard | 56 ms | 57 ms | +23.57M |
| 400 days | 56 ms | 60 ms | −363.39M |
| All strikes | 65 ms | 60 ms | −1.47B |
| All strikes, hedging view | 54 ms | 62 ms | −1.47B |

The milliseconds are the longest freeze. `ES`'s price was moving and `SPY`'s was not. An earlier run with the pane hidden showed stalls of up to 36 seconds with no slow work recorded, most likely the browser slowing a hidden page, so it was thrown out.

**Not covered:** option quotes moving, since the options market had closed; and the "Schwab did not answer" message on screen, since `ES` was on `SPY`.

## After the install

Installed November 4 at 21:56 CT, with about 9 seconds of downtime. On real data, `ZC` was added at 21:57:06 CT, inside its window, and showed its settlement of 444.25 with no date. The first quote after the window ended, at 22:00:03 CT, dated it November 4. `ES` was added at 21:57:07 CT, past its window, and showed 7720.50 dated November 4 at once. Schwab's evening change itself has not been watched on this code.

## Desk checklist

1. After the install, in the evening: add a Schwab future before about 18:20 CT. Its settlement shows with no date, then the new value with today's date.
2. Add one the next morning: yesterday's date, as before.
