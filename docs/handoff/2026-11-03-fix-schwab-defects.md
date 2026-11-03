# November 3, 2026 — five Schwab defects from the market-data audit (`fix/schwab-defects`)

## What you see

- **GEX levels:** an impossible gamma value from Schwab no longer moves them. When one is replaced, the gamma panel's info line says so.
- **Live near-price updates:** the levels and profile now follow the streamed near-price contracts between chain requests, as the text always claimed. The zero-gamma curve and expected moves still follow the chain, and the text now says that.
- **SPY book:** the same firm with the same size and quote time in both Schwab book services counts once, listed as "NYSE book + Nasdaq book" in the hover.
- **Market-maker hover:** quote times read "10:00:04.176 New York", not "10:00:04.176Z".
- **ES / NQ index check:** a failed check is tried again after 15 minutes, not the next day. ES and NQ will usually still use SPY and QQQ, because Schwab's index chains show open interest on too few contracts; the screen states the reason.

## What changed

- `src/core/gex.mjs`: `gammaOutliers`, used by `selectNear` (main levels) and `selectChain` (panels). A gamma is replaced by the model's only when it is above 0.05, at least 5 times the model's from the contract's own IV, and at least 5 times the other side's at the same strike and expiry. The chain and the saved captures keep Schwab's raw value.
- `server/desk/gex.mjs`: `applyLive` rebuilds the selection when newer records arrive; `INDEX_RETRY_MS` (15 minutes) on a failed index check.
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

**Maker time:** against the snapshot times on November 2, Schwab's quote time minus New York time of day has a median of 0 to 1 second across three hours (one sampled hour had only 2 readings).

## Checks

The local gate and the review are reported on the PR. New tests use values worked out separately from the code: the QQQ 710 put, a streamed gamma changing the net at a strike, the SPY NSDQ duplicate, and an index recovering after 15 minutes.

## Limits

- If both sides of a strike are wrong together, the check misses it.
- Rounded gamma on SPY and QQQ remains: the levels hold, the dollar totals can be off by up to about 20%.
- The 50% open-interest rule for index chains is unchanged. On October 30 regular hours, NDX had open interest on 61 of 160 selected contracts, so it would still be refused.
- The one-second book limit is unchanged, so Schwab's own delivery rate is still not measured.

## Desk checklist

1. A QQQ or SPY gamma panel draws its levels, with the near-price streaming note present.
2. A SPY DOM level hover shows New York times.
3. ES and NQ gamma levels draw from SPY and QQQ, with the reason stated.
