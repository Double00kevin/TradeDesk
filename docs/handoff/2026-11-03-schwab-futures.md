# November 3, 2026 — Futures through Schwab as desk markets (`feat/schwab-futures`)

Part 2 of 3 of step 4 of the Schwab work: class shares (done), futures, then forex. High-risk class: it touches the provider connection and market data, so it installs only on Kevin's decision.

## What you see

- **Instrument picker, Schwab:** the source now reads "Schwab (stocks, ETFs, futures)". Choose CME, CBOT, NYMEX or COMEX and the product buttons appear, except the three Eurex ones Schwab doesn't carry. `ES` picks Schwab's active contract. Typing `/ES` lists the contracts, nearest first. Typing `ESZ6` finds it on CME even with US equities still selected. Typing part of a product's name, such as "gold", works on its exchange.
- **A chart, DOM or watchlist on it:** `ESZ6 · CME` with the badge `LIVE L1 · SCHWAB`, next to your Rithmic `ESZ6`, which is untouched. The two are separate markets and recordings.
- **Products outside the desk's list** also work: `PL`, `PA`, `LE`, `HE`, `ZM`, `ZL`, `EMD`, `NKD`, `TN`, `BZ` and others, found by typing a slash. Tick and point value come from Schwab, and the desk keeps them (`settings.futureReferences`), so a restart, a replay of a later day and a seek in that replay stay on the right prices.
- **A contract Schwab doesn't have** says so on the market: "Schwab has no contract /ESU26: it may have expired". So does the wrong exchange: "GC trades on COMEX, not CME".
- **Gamma:** ES and NQ on Schwab project QQQ and SPY the same way they do on Rithmic. Anything else says to choose "Schwab futures options" in the gamma panel.
- **What Schwab doesn't give for futures, in the instrument dialog too:** individual trades, buyer or seller side, a book. So footprint, delta and heatmap are not available on a Schwab future; those stay on Rithmic.

## What changed

- `server/desk/schwab.mjs`: `schwabFutureName` and `deskFutureSymbol` translate names. `subFuture` asks Schwab first, then subscribes `LEVELONE_FUTURES` and `CHART_FUTURES`. `futureRef`, `futureSearchRows` and `searchRows` answer the picker. `futureCloseDate` dates the close. `keyOf`, `factKey` and `sessionOf` replace the fixed `US:` in the quote and minute paths. `schwab-look` no longer streams the futures services, since its idle drop would unsubscribe a live market.
- `server/desk/service.mjs`, `server/desk/replay-apply.mjs`, `server/desk/replay-worker.mjs`: `schwab-details` takes an exchange. `rememberReference` keeps what Schwab said about a product outside the table, and `seedInstrument` gives it to a new market before any price: live, in a replay, in the seek worker and in the closed days' saved snapshots (`server/desk/day-keyframes.mjs`). The replay engine goes to version 21 (`server/desk/keyframes.mjs`), so the desk builds its saved seek points again after this install, and seeks are slower until it has.
- `src/desk/chart/chart.ts`: a chart reads its history again if the tick changes after it asked.
- `server/desk/gex.mjs`: the automatic gamma source covers a Schwab future.
- `src/core/capabilities.mjs`: a table for a Schwab future; the stocks' book and hours facts don't apply to it.
- `src/desk/context.ts`, `src/desk/instrument-info.ts`, `src/desk/panels/chart-panel.ts`, `src/desk/main.ts`: the picker, the dialog, the badge, the tooltip.
- `docs/REFERENCE.md`, `docs/LIVE_PROTOCOL.md`: a Schwab futures column and section.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-futures.test.mjs` works its expected values by hand from Schwab's real replies of that evening.

**Seen on real data before building:** 32 of the desk's 35 products answer at Schwab, all with the tick and point value in the desk's table, `ZT` at 1/256 and `6J` at 0.0000005 among them. Treasury prices arrive as decimals. An expired or unknown contract answers `invalidSymbols`. `/ES` answers under `/ESZ26`, `/ZS` under `/ZSF27`. Name searches ("crude", "Gold") find no futures. The earlier samples are in [the sample report](2026-11-03-schwab-samples.md).

**Not yet seen, until it is installed:** any of this running on the desk. See the checklist.

## Limits

- **No trades:** a Schwab future's chart is built from level 1 prices and Schwab's minute volume, as on a stock. It has no tick volume or sides.
- **The close's date is a rule, not a fact from Schwab.** Schwab sends the close without a date. Watched on November 4: it changed at about 18:20 CT, within a second of Rithmic's final settlement, and the date was right on a running desk. A value first seen from the regular close until 3 hours after the reopen stays undated until it changes or those hours end ([fix](2026-11-04-schwab-settlement-date.md); [evening checks](2026-11-04-schwab-evening-checks.md)). A value first seen between the close and the reopen is undated until the reopen, then dated by the same rule.
- **A chart added mid-session is not blank (corrected after install).** This said it would be, from reading the code. On the running desk it has the whole session: Schwab's price history ignores the end date the desk sends and answers up to now, where Rithmic honours it.
- **Older history is the front contract's, not this one's.** Before the September roll, Schwab's `ESZ6` daily bars are the September contract's, about 70 points away with its larger volume, so a Schwab chart jumps at the roll. Rithmic has the true `ESZ6` there.
- **Outside the table, if Schwab doesn't answer at the moment it is added,** the market says so and stays refused until it is removed and added again, or the desk restarts. Picking it again does not retry. A product in the table goes on.
- **The picker's details for a search row outside the table** show point value 1 and tick 0.01 above Schwab's real figures, until the market is added. A product outside the table is taken to be priced in US dollars.
- **What the desk keeps about a product outside the table** is one set of figures per contract, in `settings.json`. If that file is lost, replays of those products go back to a tick of 0.01. If Schwab ever changed a contract's tick, older replays would use the newest one, and prices already held would read wrong until a restart. In either case, saved seek points built meanwhile keep the old figures until the next replay-engine change, so a seek can disagree with what the replay showed when it opened.
- **Rare states:** if Schwab refuses a contract already on the desk when asked again, the market reads refused while its feed keeps coming. A source stopped while Schwab was answering can read subscribed until the next connect. A chart's reference history and overlays can hold the old grid if their reply beats a product's first answer from Schwab.
- **Session hours** come from the desk's exchange table. Products that keep shorter hours, such as cattle and hogs, use their exchange's table for the regular session.
- **Contracts far out** have a last price of 0 at Schwab, so they show bid, ask and nothing else until they trade.
- **Exchanges:** nothing on ICE, CFE or Eurex through Schwab. Asked for 5 ICE, 1 CFE and 3 Eurex products, it answered nothing.
- **A contract under two names:** `ESZ6` and `ESZ26` are one contract, and the second is refused while the first is on the desk. Typing `/ESZ26` on CME names it `ESZ26`, where `/ES` gives `ESZ6`, so one contract can have recordings in two folders on different days.
- **Unchanged and still open from before:** a chart left open across a session roll can count some volume twice (modelled).

## Desk checklist

1. Add `ES` through Schwab beside the Rithmic `ESZ6`. Compare last, bid, ask, session high and low, volume and settlement.
2. Compare one-minute and five-minute history bars with Rithmic's, and daily bars.
3. Confirm the chart updates and that minute volume arrives.
4. Gamma on the Schwab `ES`: same levels as on Rithmic.
5. `ZN` in 32nds and `6J` in its tiny ticks; `CL` and `GC`.
6. `PL` from a slash search, with its tick and point value.
7. An expired contract and a wrong exchange: the message on the market.
8. Remove each one; Rithmic's `ESZ6` keeps running.
9. A recording in `schwab/CME_ESZ6`, and its replay; a replay of `PL` from a later hour, with its prices against the live ones, and a seek in it on a closed day.
10. Across an evening reopen, and for `ZN` and `6E` around their settlement, when the settlement changes and what date it carries; a desk started at a weekend.
