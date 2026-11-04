# November 3, 2026 — Class shares and preferreds as desk markets (`feat/class-shares`)

Part 1 of 3 of step 4 of the Schwab work: class shares, then futures, then forex.

Schwab writes these stocks with a slash: `BRK/B`, `BF/B`, `JPM/PRJ`. The desk's Schwab connection refused a slash, so they could not be added, and `BRK.B`, which Schwab calls invalid, could be added and stayed empty.

## What you see

- **Instrument picker, Schwab:** `BRK/B` is an ordinary row you can pick. Typing `BRK.B` finds it and offers `BRK/B`, and pressing Select with it typed picks `BRK/B`.
- **Charts, DOM, watchlist, scanner lists and movers:** these stocks work like any other.
- **Currency pairs and futures** still show details only. They are the next two parts.

## What changed

- `server/desk/schwab.mjs`: `slashedStock` tells a stock from a pair by a list of currency codes, since `JPM/PRJ` and `EUR/USD` have the same shape. `sub` accepts these stocks, and search turns a dotted name into its slashed one.
- `server/desk/gex.mjs`: chain captures for such a stock go in a folder named `BRK~B`.
- `server/desk/service.mjs`: `schwab-expirations` accepts the name.
- `src/desk/context.ts`, `src/desk/instrument-info.ts`, `src/desk/panels/scanner-panels.ts`, `src/desk/scanner-filter.ts`: the picker and the lists.

## Checks

The local gate and the review are reported on the PR.

**Seen on real data before building:** `BRK/B` and `BF/B` answer quotes as EQUITY (557.07 and 28.95), with 5-minute history and option chains of 84 and 24 contracts in a small sample. `BRK.B` is an invalid symbol. `BRK/.*` lists `BRK/A` and `BRK/B`, and `JPM/.*` and `BAC/.*` list preferreds such as `JPM/PRJ`.

## Limits

- **The stream is not proven for these names.** Quotes and history answered, but no live stream record with a slash has been seen. Checklist item 1 does that, on a real market.
- **A slashed name outside the currency list is treated as a stock.** A pair using a code not on the list would be accepted as a stock and stay empty. The list has the 28 codes most likely to appear.
- **A saved `BRK.B` market stays as it is:** remove it and add `BRK/B`.
- Option symbols on these stocks have not been seen. The desk accepts a slash in them, so the live option subset and option book may need a look.

## Desk checklist

1. Add `BRK/B`: in market hours it streams, and its chart, DOM and watchlist row fill.
2. Gamma panel on `BRK/B`: levels appear, with no "capture not saved" line.
3. Scanner list and movers keep a slashed symbol.
4. Typing `BRK.B` offers `BRK/B`.
