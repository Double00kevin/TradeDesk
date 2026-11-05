# November 5, 2026 — The hedging view works out its numbers once per chain (`fix/gamma-hedging-held`)

Found on the [all-strikes install](2026-11-05-schwab-all-strikes.md#after-the-install): with `ES` on all 14,488 contracts, the gamma panel's hedging view kept the desk window busy 59% of the time. Kevin said to fix it.

## What you see

The hedging view looks the same and shows the same numbers. The last-price line still moves on every price change. The window should stop stuttering on big chains while that view is open. No setting was added.

## What changed

`src/desk/panels/gamma-panel.ts`, `renderHedging`: the panel keeps the last result and reuses it while the chain, the selection, the carry, the ratio and the future's point value are all unchanged. A price change changes none of those.

I had suggested recalculating about once a second on big chains. Reading the code showed that is not needed: the calculation never reads the latest price. It reprices every contract around the chain's own spot, so between chains it would only repeat the same answer. This also covers every chain size, not just big ones, and nothing on screen is ever up to a second behind.

The chart's hedging column already kept its result this way (`hedgingNow` in `src/desk/chart/chart.ts`), so only the panel had the problem.

## Checks run

- **Focused test:** a new test in `tests/desk-residuals-panels.test.mjs`, the real panel on the fake page, counting how often the calculation runs.
  - Two price changes on the standard chain and one on a wider chain: no recalculation, the same numbers, and the line lands on the hand-worked position for the new price.
  - Each of these gives the same numbers as a fresh calculation: a new capture, the wider chain, `r` alone, `q` alone, one expiry, a strike range, a new ratio on the same chain, a new point value.
  - It fails on the previous code: 20,604 logarithms on one price change where it allows under 102, the number of contracts in the example.
- **Eight deliberate breaks, all caught:** the check without the chain, the selection, `r`, `q`, the ratio or the point value, one that never reuses, and one that always reuses.
- **Related tests:** 58 of 58 across the panel test files. Typecheck clean.

## Limits

- **Not measured on the desk yet.** The improvement is expected from the code, and is not a measured number until it is installed and timed on `ES` with the browser pane showing.
- **The chain arriving still costs the same.** The hedging calculation still runs once when a chain arrives, about 150 ms on `ES` at this size, up to once every 5 minutes on a wider chain.
- **The rest of the panel still redraws on each price change.** At this size that was under 50 ms a time in the normal view on November 5.

## Desk checklist

1. In market hours, put `ES` on all dates, all strikes and "Chain: all strikes, 45 days", in the hedging view. The longest freeze and the busy share should both fall well below the 239 ms and 59% measured before, with the last-price line still moving.
2. Change the carry and the strike range. The numbers should change at once.
