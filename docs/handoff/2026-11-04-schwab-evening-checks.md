# November 4, 2026 — Schwab checks at the close and through the evening (`docs/schwab-close-records`)

Docs only: no code changed and nothing to install. This records what the Schwab work still had to prove on a real market day, and a Rithmic outage found while doing it.

## Rithmic went down at 16:00 CT

**What happened.** The Rithmic recordings for `ES`, `NQ` and `6E` end at 16:00:03 CT. R|Trader Pro was open and responding, but at 17:11 CT it had no TCP connection to anything. The desk gave up on the market data after 3 minutes, then retried about once a minute, and every try ended in "login timed out". Kevin signed R|Trader Pro back in, and the desk connected by itself at 17:35:42 CT, on its next try.

**What it cost.** The order book from the 17:00 CT reopen to 17:35:42 CT, about 35 minutes, on every Rithmic market. The market was shut from 16:00 to 17:00 CT.

**The trades came back.** Volume of the recovered trades from 17:00 CT, against Rithmic's own session volume at the reconnect:

| Market | Recovered | Rithmic's session volume |
|---|---|---|
| `ES` | 5,502 | 5,503 |
| `NQ` | 4,283 | 4,283 |
| `6E` | 452 | 452 |

The one `ES` contract is not traced. The desk's session start read 17:00 CT November 4 afterwards. Only these three markets were added up.

**Not known.** Why it dropped. It had run since November 1, and no other server log still on disk shows this failure, but those logs are short. Check tomorrow just after 16:00 CT: the same time again points to something scheduled.

**Noticed.**
- The desk gave no message that said R|Trader Pro needed signing in. Its source read "reconnecting, login timed out", and nothing told Kevin for over an hour. Not changed: he said no extras, so it is his call.
- The desk's history request reads 17:00 CT on November 3, a day too early, apparently because the market still held the old session when it subscribed. Rithmic sent nothing older than 17:00 CT on November 4. That is one sighting, relevant to the open question of how far back Rithmic's history reaches, and it does not settle it.

## Schwab's settlement: when it changes

| | Rithmic | Schwab, value changed | Schwab's value and date |
|---|---|---|---|
| `ES` | 15:00 CT, 7720.5 | 18:20 CT | 7720.5, November 4 |
| `6E` | 14:00 CT, 1.12415 | 18:22 CT | 1.12415, November 4 |
| `ZN` | not read | 18:22 CT | 106.890625, November 4 |

Those Schwab times are one evening. The night before, the new value was in place by about 19:28 CT, and that change was not watched.

**A running desk gets it right.** The value and date match Rithmic's. The worry in the first-quote report, that `6E` would change at 14:00 and carry the wrong date for a day, did not happen.

**Schwab is behind for part of the evening.** From about 15:00 CT to about 18:20 CT, Schwab's prior settlement is still the day before's while Rithmic already has the new one. That is Schwab's data and the desk shows it as sent.

**Schwab's `settleTime` cannot be used to date it.** At 16:03 CT it already read the new day's settlement time while the price was still the old one.

**A limit, recorded and not fixed.** A desk started or restarted between 17:00 CT and Schwab's change dates the old value with the previous trading date: 7596.75 would read November 4 when it is November 3's. It corrects itself when the value changes: at most about 80 minutes later on tonight's timing, and it could be longer on a night when Schwab changes later. This was run through the real `futureCloseDate`:

| Value first seen | Date given | Right? |
|---|---|---|
| Restart at 12:00 CT | November 3 | Yes |
| Restart at 15:30 CT | Blank | Yes, undated until the reopen |
| Restart at 17:30 CT, before the change | November 4 | **No, it is November 3's value** |
| The change at 18:20 CT, desk running | November 4 | Yes |
| Restart at 19:00 CT, after the change | November 4 | Yes |

## Currency pairs across 17:00 New York

- **Schwab pauses for about an hour.** The last price was at 15:59:06 CT on both pairs, and the first after it at 17:00:06 CT. Schwab's own REST reply was frozen at the same prices during the pause. One day seen.
- **The new day.** High and low restarted at 17:00:06 CT. The open and close arrived at 17:00:35 CT, inside the known one-minute delay. Open, close, high and low all match Schwab's REST reply at 17:11 CT.
- **The close's date is right.** `EUR/USD` 1.12286 and `USD/JPY` 158.386 read November 4.
- **Not explained.** Schwab's `USD/JPY` close of 158.386 is not the last price before the pause (158.42). It matches the price at 17:00:27 CT, and the desk shows it as sent.

## Wider chains, run at 15:50 CT, after the stock close

Contracts, with the time each choice took:

| Market | Standard | 120 days | 400 days | All strikes |
|---|---|---|---|---|
| `SPY` | 2,620 | 3,414 (1.8 s) | 4,534 (2.9 s) | 5,654 (3.3 s) |
| `ES` on `$SPX` | 4,800 | 5,924 (3.5 s) | 8,056 (4.7 s) | Refused after 13.9 s |

- **The refusal reads:** "Schwab did not answer $SPX with all strikes, 45 days (http-502); showing the standard chain."
- **Levels do not move** with the choice: `SPY` call wall 770, put wall 750, flip 767.9; `ES` 7775, 7600, 7689.12.
- **`ES` is on `$SPX` again.** Last night it was on `SPY` because `$SPX` showed no open interest.

## What these checks did not cover

- The window's behaviour under "All" during a session (the stock session had closed), and the panel's wording on screen.
- A seek through a closed day's real recording for `PL` and a pair. It needs a finished day.

## After the checks

The five test markets were removed at 19:37 CT (`schwab|CME:ESZ6`, `schwab|CBOT:ZNZ6`, `schwab|CME:6EZ6`, `schwab|FX:EUR/USD`, `schwab|FX:USD/JPY`). None was in Kevin's layout. Their recordings stay. Rithmic and Schwab stayed connected, and the Rithmic recording kept growing.

## Desk checklist

1. Just after 16:00 CT tomorrow: is Rithmic still connected?
2. During market hours: the gamma panel on `SPY` and `ES` under "All", and its wording.
