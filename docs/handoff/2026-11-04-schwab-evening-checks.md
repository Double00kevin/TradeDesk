# November 4, 2026 — Schwab checks at the close and through the evening (`docs/schwab-close-records`)

Docs only: no code changed and nothing to install. This records what the Schwab work still had to prove on a real market day, and a Rithmic outage found while doing it.

## Rithmic went down in the evening break

**What happened.** R|Trader Pro lost its connection some time after the 16:00 CT close. At 17:11 CT it was open and responding but had no TCP connection to anything. The desk had given up on the market data after 3 minutes and was retrying about every 90 seconds (a 60-second pause and a 30-second login wait), and every try ended in "login timed out". Kevin signed R|Trader Pro back in, and the desk connected by itself at 17:35:42 CT, on its next try.

**When it dropped is not known exactly.**
- The recordings do not date it. The last Rithmic lines are at 16:00:00 CT, but the feed is normally silent after that: on November 2 and 3, `ES` had nothing from 16:00:00 until a settlement line at about 16:39 CT.
- That line never came on November 4, so the drop was between 16:00:00 and about 16:39 CT.
- Adding up the desk's retries, pauses and 3-minute wait back from 17:35:42 CT puts it at about 16:25 CT, and no later than about 16:28 CT. `server.log` has no timestamps, so this is an estimate.

**What it cost.** The order book on every Rithmic market from about 16:45 CT, when it normally restarts for the pre-open, to 17:35:42 CT. No trading was missed before 17:00 CT.

**The trades came back.** Volume of the recovered trades from 17:00 CT, against Rithmic's own session volume at the reconnect:

| Market | Recovered | Rithmic's session volume |
|---|---|---|
| `ES` | 5,502 | 5,503 |
| `NQ` | 4,283 | 4,283 |
| `6E` | 452 | 452 |

The one `ES` contract is not traced. The desk's session start read 17:00 CT November 4 afterwards. The review read eight of the other ten markets running: six match, and `6S` (224 of 225) and `ESH7` (2 of 3) are also one short. `MES` and `MNQ` were not added up. This outage began while the market was shut, so a drop in the middle of a session is not covered by it.

**Not known.** Why it dropped. It had run since November 1, and no other server log on disk shows this failure, back to October 31. To see whether it repeats, check after about 16:45 CT on November 5. A check at 16:00 CT would read connected and prove nothing.

**Noticed.**
- The desk gave no message that said R|Trader Pro needed signing in. Its source read "reconnecting, login timed out", and Kevin heard only because this check happened to look at 17:11 CT. Not changed: he said no extras, so it is his call.
- The desk's history request reads 17:00 CT on November 3, a day too early, apparently because the market still held the old session when it subscribed. Rithmic sent nothing older than 17:00 CT on November 4. That is one sighting, relevant to the open question of how far back Rithmic's history reaches, and it does not settle it.

## Schwab's settlement: when it changes

| | Rithmic preliminary | Rithmic final | Schwab changed | Schwab's value and date |
|---|---|---|---|---|
| `ES` | 15:00:20 CT, 7720.5 | 18:20:36.1 CT | 18:20:36.9 CT | 7720.5, November 4 |
| `6E` | 14:00:16 CT, 1.12415 | 18:22:25.5 CT | 18:22:25.7 CT | 1.12415, November 4 |
| `ZN` | Not recorded on Rithmic | Not recorded on Rithmic | 18:22:22 CT | 106.890625, November 4 |

**Schwab appears to carry only the final settlement.** It moved within a second of Rithmic's final on both markets that can be compared. That is one evening.

**The time moves from night to night.** Rithmic's final for `ES` came at 18:52:09 CT on November 2, 19:22:59 CT on November 3 and 18:20:36 CT on November 4. So Schwab's change should not be read as a fixed 18:20 CT. Schwab's own change was only watched on November 4.

**A running desk gets it right.** The value and date match Rithmic's. The worry in the first-quote report, that `6E` would change at 14:00 and carry the wrong date for a day, did not happen.

**Before the final, the two differ.** From Rithmic's preliminary (14:00 CT for `6E`, 15:00 CT for `ES`) until the final, Rithmic shows the new figure and Schwab still shows the day before's. That is Schwab's data and the desk shows it as sent.

**Schwab's `settleTime` cannot be used to date it.** At 16:03 CT it already read the new day's settlement time while the price was still the old one.

**A limit, with a [fix in a later PR](2026-11-04-schwab-settlement-date.md); that report says whether it is installed.** As first measured, the desk dated the old value with the previous trading date, once the session reopens, when it first sees a Schwab future any time from that product's regular close (15:00 CT for `ES`, 13:30 CT for `CL`, 12:30 CT for `GC`) until Schwab's change. That covers a desk start or restart, and also adding or re-adding the future on a running desk, which is ordinary use in the evening. For `ES`, 7596.75 would read November 4 when it is November 3's. It corrects itself when the value changes: about 80 minutes after the reopen on November 4's timing, and about 2 hours 20 minutes if Schwab moved with Rithmic's final on November 3. Only Schwab's futures are affected. This was run for `ES` through the real `futureCloseDate`, and the review repeated it through the real `level1` with a future added on a running desk:

| Value first seen | Date given | Right? |
|---|---|---|
| Started or added at 12:00 CT | November 3 | Yes |
| Started or added at 15:30 CT, until the reopen | Blank | Yes, undated |
| The same desk after the 17:00 CT reopen, before the change | November 4 | **No, it is November 3's value** |
| Started or added at 17:30 CT, before the change | November 4 | **No, it is November 3's value** |
| The change at 18:20 CT, desk running | November 4 | Yes |
| Started or added at 19:00 CT, after the change | November 4 | Yes |

## Currency pairs across 17:00 New York

- **Schwab pauses for about an hour.** The last price was at 15:59:06 CT on both pairs, and the first after it at 17:00:06 CT. Schwab's own REST reply was frozen at the same prices during the pause. One day seen.
- **The new day.** High and low restarted at 17:00:06 CT. The open and close arrived at 17:00:35 CT, inside the known one-minute delay. Open, close, high and low all matched Schwab's REST reply at 17:11 CT.
- **The close's date is right.** `EUR/USD` 1.12286 and `USD/JPY` 158.386 read November 4.
- **The close's value is not understood.**
  - `USD/JPY` 158.386 is not the last price before the pause (158.42). It matches the price at 17:00:27 CT.
  - It then moved to 158.361 at 19:30:36 CT, while the price was about 158.08. The date stayed November 4.
  - `EUR/USD` 1.12286 is also not its last price before the pause (1.122875).
  - The desk shows what Schwab sends, so treat a pair's "previous close" as Schwab's figure, not a fixed settlement.

## Replay and seek on a closed day

Run at about 19:50 CT on the November 4 recording, on `NYMEX:PLF7` (a product outside the desk's table) and both pairs. Each replay was opened, sought, read and closed. The expected values were read from the raw recording without the replay engine.

| Market, seek time | Tick | Open / high / low | Bid / ask | Tape | Matches recording |
|---|---|---|---|---|---|
| `PLF7`, 21:16:20 CT Nov 3 | 0.1 | 1421.8 / 1435.1 / 1388.9 | 1397.2 / 1398.0 | 5 | Yes |
| `EUR/USD`, 14:00 CT | 0.000005 | 1.118795 / 1.127295 / 1.118655 | 1.12226 / 1.1224 | 13,578 | Yes |
| `USD/JPY`, 14:00 CT | 0.0005 | 158.6865 / 158.7435 / 157.3835 | 158.483 / 158.497 | 14,181 | Yes |

The tape is shorter than the recorded price lines because the desk drops an unchanged price within a second. That rule, applied by hand to the raw lines, gives exactly these counts. `PLF7` has only 56 seconds of recording, so that is a small test. These markets were read at one seek time each.

## Wider chains, run at 15:50 CT, after the stock close

Contracts, with the time each choice took:

| Market | Standard | 120 days | 400 days | All strikes |
|---|---|---|---|---|
| `SPY` | 2,620 | 3,414 (1.8 s) | 4,534 (2.9 s) | 5,654 (3.3 s) |
| `ES` on `$SPX` | 4,800 | 5,924 (3.5 s) | 8,056 (4.7 s) | Refused after 13.9 s |

- **The refusal reads:** "Schwab did not answer $SPX with all strikes, 45 days (http-502); showing the standard chain."
- **Levels do not move** with the choice: `SPY` call wall 770, put wall 750, flip 767.9; `ES` 7775, 7600, 7689.12.
- **`ES` was on `$SPX` at 15:50 CT.** It was on `SPY` the night before and again at 20:39 CT that night, because `$SPX` failed the open-interest rule, as designed ([rule](2026-11-03-fix-schwab-defects.md)).

## What these checks did not cover

- The window's behaviour under "All" with option quotes moving; the options market had closed. Run with `ES` prices moving, it held up ([settlement date report](2026-11-04-schwab-settlement-date.md#the-gamma-panel-that-night)).
- The "Schwab did not answer" message on screen, which needs `ES` on `$SPX`. The desk's reply carried that wording at 15:50 CT, and an automated test checks the reply's note; nothing has checked it on screen.

## After the checks

The five test markets were removed at 19:37 CT (`schwab|CME:ESZ6`, `schwab|CBOT:ZNZ6`, `schwab|CME:6EZ6`, `schwab|FX:EUR/USD`, `schwab|FX:USD/JPY`). None was in Kevin's layout. Their recordings stay. Rithmic and Schwab stayed connected, and the Rithmic recording kept growing.

## Desk checklist

1. After about 16:45 CT on November 5: is Rithmic still connected, and did `ES` record its pre-open line at 16:45 CT?
2. During market hours: the gamma panel on `SPY` and `ES` under "All", and its wording when `ES` is on `$SPX`.
