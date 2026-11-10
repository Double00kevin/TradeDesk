# November 3, 2026 — five Schwab defects from the market-data audit (`fix/schwab-defects`)

## What you see

- **GEX levels:** an impossible gamma value from Schwab no longer moves them. When one is replaced, the gamma panel's info line says so.
- **After the close:** the day's expired contracts leave the main levels, as they already did in the gamma panel, so the evening ES and NQ levels and the panel agree.
- **Live near-price updates:** the levels table and the chart's GEX column now follow the streamed near-price contracts between chain requests. Zero gamma, major and minor gamma, expected moves, the panel's profile view, activity levels and coverage follow the chain, and the panel now says so. A streamed field older than the chain is ignored.
- **SPY book:** the same firm with the same size and quote time in both Schwab book services counts once, listed as "NYSE book + Nasdaq book" in the hover.
- **Market-maker hover:** quote times read "10:00:04.176 New York", not "10:00:04.176Z".
- **ES / NQ levels can move to SPX / NDX strikes.** A failed index check is tried again after 15 minutes, from 08:00 to 16:15 New York on weekdays, not the next day. On most recorded days the index chains pass for a large part of the session (below), so expect index strikes during the day and SPY / QQQ when they do not pass; the screen states which and why. A chain that stops passing stays on SPY / QQQ for 15 minutes, so the levels do not change route with every chain. **Expect a jump at 16:00 New York:** once the day's contracts expire, NDX usually drops below the open-interest line (October 23: 115 to 66 of 160; October 26: 97 to 61), and since retries stop at 16:15, NQ stays on QQQ until the next morning: open interest is back after 08:00 New York on the days recorded.

## What changed

- `src/core/gex.mjs`: `gammaOutliers`, used by `selectNear` (main levels) and `selectChain` (panels). A gamma is replaced by the model's only when it is above 0.05, at least 5 times the model's from the contract's own IV, and at least 5 times the other side's at the same strike and expiry. The chain and the saved captures keep Schwab's raw value.
- `server/desk/gex.mjs`: `applyLive` rebuilds the selection when newer records arrive (a streamed zero or an empty IV does not replace what the chain has); `INDEX_RETRY_MS` (15 minutes) on a failed index check and on a chain that stops passing.
- `selectNear` leaves out a contract at or after its expiry, as `selectChain` does.
- `server/desk/snapshot.mjs`: the venue tag `N+Q` passes through the snapshot API, whose text now says the quote time is New York time of day.
- `server/desk/schwab.mjs`: `mergeBooks` counts an exact duplicate once and tags it `N+Q`. No quote time, a different size or a different time stays two quotes, since no order id exists to prove otherwise.
- `src/desk/makers.ts`, `src/core/capabilities.mjs`: the time label and the book label. The one-second limit is named as the desk's, not Schwab's.
- A test and the name table no longer say Schwab lacks name search.

## Evidence on your recordings

Market-hours snapshots, October 30 and November 2, old rule (none) against the new one:

| Symbol, day | Snapshots | Fixed in | Peak moved | Zero-cross moved | Walls moved |
|---|---|---|---|---|---|
| SPY Oct 30 | 361 | 14 | 2 | 7 | 0 |
| SPY Nov 2 | 362 | 9 | 4 | 4 | 0 |
| QQQ Oct 30 | 380 | 11 | 5 | 2 | 0 |
| QQQ Nov 2 | 361 | 13 | 4 | 5 | 0 |
| META Oct 30 | 361 | 5 | 3 | 4 | 0 |
| META Nov 2 | 360 | 3 | 3 | 2 | 0 |
| SPCX Oct 30 | 381 | 10 | 2 | 3 | 0 |
| SPCX Nov 2 | 399 | 5 | 3 | 3 | 0 |

Examples: QQQ November 2 15:03 UTC, peak 680 → 700 with the price at 694.91; SPY October 30 16:59 UTC, peak 766 → 755 with the price at 755.92.

**A correction:** on November 2 I reported walls moving in 38 of 380 QQQ snapshots on October 30. That came from a rougher filter that also flagged real near-the-close values, where the call and put agree. With the call-and-put check, walls did not move in any of these snapshots.

**After the close, the review's examples:** SPY October 30 23:16:56 UTC, the 757 put at 3.984 with open interest 8,679 made 757 the peak and 762 the call wall; QQQ October 30 20:31 UTC, the 692 put at 4.963. Those contracts have expired and now leave the selection.

**Index open-interest share of the selected contracts, from captures (sampled, new selection):**

| Day | Result |
|---|---|
| $NDX Oct 22 | passes 12:07–16:33 UTC, on and off from 14:47 |
| $NDX Oct 23 | passes 15:08–19:52 UTC |
| $NDX Oct 26 | passes 12:56–19:55 UTC |
| $NDX Oct 30 | passes 13:14–13:26 UTC, then about 62 of 160 |
| Nov 3 | $NDX 126 of 160, $SPX 160 of 160 |

**A second correction:** I told Kevin on November 3 that ES and NQ would probably stay on SPY and QQQ. These recordings say otherwise.

**Maker time:** against the snapshot times on November 2, Schwab's quote time minus New York time of day has a median of 0 to 1 second across three hours (one sampled hour had only 2 readings).

## Checks

The local gate and the review are reported on the PR. New tests use values worked out separately from the code: the QQQ 710 put, a streamed gamma changing the net at a strike, the SPY NSDQ duplicate, and an index recovering after 15 minutes.

## Limits

- If both sides of a strike are wrong together, the check misses it.
- **Index gamma stays coarse.** Schwab's index chains carry only a few distinct gamma values (2 to 9 across about 4,500 NDX contracts). On the one NDX snapshot compared, the top strikes matched a model and the total differed by about 14%. Index-strike levels will be used more often after this change, so treat their dollar totals as rough.
- **The duplicate fix is small.** In SPY's 15:00 UTC hour on November 2 it removes 0.11% of the shares shown. Up to about 3.3% remains possibly double-counted: the same firm at the same price with a different size or time, which cannot be proven the same.
- **Streamed values:** no recording of the option stream exists, so they were checked with hand-made records and need a live look at install.
- **Maker time** data starts after the November 1 clock change, so New York time and a fixed five-hour offset cannot be told apart until the clocks change again.
- **ES evening levels on index strikes** are untested: no after-hours SPX capture is kept. SPY evening levels draw.
- **Index retries** save a chain capture each try: at most about 130 KB per index every 15 minutes in the retry hours, about 8 MB a day if both are refused all day.
- Rounded gamma on SPY and QQQ remains: the levels hold, the dollar totals can be off by up to about 20%.
- The 50% open-interest rule for index chains is unchanged. On October 30 regular hours, NDX had open interest on 61 of 160 selected contracts, so it would still be refused.
- The one-second book limit is unchanged, so Schwab's own delivery rate is still not measured.

## Desk checklist

1. A QQQ or SPY gamma panel draws its levels, with the near-price streaming note present.
2. A SPY DOM level hover shows New York times.
3. ES and NQ gamma levels draw, and the panel states whether they come from index strikes or SPY / QQQ, and why.
4. On a SPY or QQQ gamma panel, the live near-price line updates and a level moves between chain requests.
