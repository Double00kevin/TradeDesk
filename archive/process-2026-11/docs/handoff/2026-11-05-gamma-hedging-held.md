# November 5, 2026 — The hedging view stops recalculating on every price change (`fix/gamma-hedging-held`)

Found on the [all-strikes install](2026-11-05-schwab-all-strikes.md#after-the-install): with `ES` on all 14,488 contracts, the gamma panel's hedging view kept the desk window busy 59% of the time. Kevin said to fix it.

## What you see

The hedging view looks the same and shows the same numbers. The last-price line still moves on every price change. The window should stop stuttering on big chains while that view is open. No setting was added.

## What changed

`src/desk/panels/gamma-panel.ts`, `renderHedging`: the panel keeps the last result and reuses it while the chain reply, the selection, the carry, the ratio and the future's point value are all unchanged. A price change alone changes none of those, so it only moves the line. Leaving the view lets go of the result.

I had suggested recalculating about once a second on big chains. Reading the code showed that is not needed, because the calculation reprices every contract around the chain's own spot and does not read the latest print. How often it now runs depends on the market:

| What the panel shows | Worked out again |
|---|---|
| `ES` on `$SPX` or a stock's own chain, wider chain | Only when a new chain arrives, up to every 5 minutes, since the ratio stays still |
| A future on an ETF chain, such as `NQ` on `QQQ`, wider chain | Also when the ratio between the two moves, as often as each gamma result, about every 2 s. Those numbers really do change, because the ratio places the profile on the future's prices |
| Any standard chain | On each gamma result that changes its stamp, about every 2 s at most, since each standard reply is a new chain to the panel. The answer is the same but the work is repeated, on a smaller chain |

The chart's hedging column already kept its result this way (`hedgingNow` in `src/desk/chart/chart.ts`), so only the panel had the problem.

## Checks run

- **Focused test:** a new test in `tests/desk-residuals-panels.test.mjs`, the real panel on the fake page, counting how often the calculation runs.
  - Two price changes on the standard chain and one on a wider chain: no recalculation, the same numbers, and the line lands on the hand-worked position for the new price.
  - Each of these gives the same numbers as a fresh calculation: a new capture, the wider chain, `r` alone, `q` alone, one expiry, a strike range, a days-to-expiry window, another market with the same capture time, a new ratio on the same chain, a new point value (checked through the futures figure, the one number the point value changes).
  - A gamma result with nothing changed costs nothing on a kept chain, and one with a new ratio works the profile out again.
  - It fails on the previous code: 20,604 logarithms on one price change where it allows under 102, the number of contracts in the example.
- **Eleven deliberate breaks, all caught:** the check without the chain, the selection, the window, `r`, `q`, the ratio or the point value, one comparing chains by capture time, one that never reuses, one that always reuses, and one keeping the result after leaving the view.
- **Related tests:** 58 of 58 across the panel test files. Typecheck clean.

## Limits

- **The chain arriving still costs the same.** The hedging calculation still runs once when a chain arrives. The whole redraw in this view averaged about 155 ms on `ES` at this size, and this calculation is part of that.
- **The rest of the panel still redraws on each price change.** At this size the normal view had no freeze over 50 ms in 15 seconds on November 5, [apart from the chain arriving](2026-11-05-schwab-all-strikes.md#after-the-install).
- **`NQ` on `QQQ` keeps some of the load.** It gains less from this fix than `ES` on `$SPX`, since the ratio can bring the work back as often as every 2 s. That was about 4% busy on `SPY`'s similar size before this fix, so it was never the heavy case.

## After the install

Merged as PR #153 (`8b73b7041eb1bc3d19118d4109d9b7f0c6b4168f`) and installed at 12:49 CT on November 5, on Kevin's yes. The recording gap was 9.1 s on `ES` and `NQ` (18:49:31.287 to 18:49:40.428 UTC). Rithmic and Schwab reconnected, and the recorder showed 0 failures.

Timed live on `ES` with all 14,488 contracts, in the hedging view, with the browser pane showing (151 to 180 frames a second):

"Busy" is the time spent in freezes over 50 ms, as a share of the window, measured the same way as before the fix.

| Window | Freezes over 50 ms | Longest | Busy |
|---|---|---|---|
| Before the fix (11:07 CT), 15 s | 57 | 239 ms | 59% |
| First hedging window after the chain first arrived, 15 s | 3 | 566 ms | 887 ms, about 6% |
| Settled hedging view, 15 s | 0 | — | 0% |
| Settled hedging view, 75 s | 1 | 67 ms | about 0.1% |
| The same capture arriving again during that run | 0 | — | — |
| Switching back to the hedging view (the one full calculation) | 1 | 127 ms | — |
| A new chain arriving | 1 | 232 ms | — |
| Normal (profile) view, 15 s | 2 | 52 ms | 103 ms, under 1% |

The numbers on screen were unchanged between price changes, and the panel redrew 54 to 62 times in 15 s, so the line still follows the price.

Not explained:

- **The 566 ms freeze in the first 15 s window after the chain first arrived.** It did not repeat in the 75 s run. The page also had a click or key press in it around then, so the cause is not known.
- **Switching the test window's market to `ES` froze for 349, 181 and 328 ms.** This is not from this change: the same switch froze for 590 and 718 ms earlier on November 5. It is the market switch loading the big chain, and is left open.

## Desk checklist

Time each check from after the first redraw: switching to the hedging view, and each new chain arriving, still does the full calculation once.

1. In market hours, put `ES` on all dates, all strikes and "Chain: all strikes, 45 days", in the hedging view. The longest freeze and the busy share should both stay well below the 239 ms and 59% measured before, with the last-price line still moving. Done November 5 for the settled view (see above); the first window after the chain arrived is the open point.
2. Change the carry and the strike range. The numbers should change at once.
