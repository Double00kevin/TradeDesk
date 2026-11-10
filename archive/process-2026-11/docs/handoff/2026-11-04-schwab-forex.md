# November 4, 2026 — Currency pairs through Schwab as desk markets (`feat/schwab-forex`)

Part 3 of 3 of step 4 of the Schwab work: class shares and futures are done, and this is the last. High-risk class: it touches the provider connection and market data, so it installs only on Kevin's decision.

## What you see

- **Instrument picker, Schwab:** choose "Currency pairs" and type a code (`EUR` lists every pair with the euro on either side) or the start of a pair (`EUR/U`). Typing `EUR/USD` and pressing Select works under US equities too, and `EURUSD` finds it under Currency pairs. Only the Schwab source offers Currency pairs, and the desk refuses a pair on any other source. Changing the source or exchange clears the rows and searches again.
- **A chart on it:** `EUR/USD · FX` with the badge `LIVE L1 · SCHWAB`, candles built from the prices Schwab sends. Six decimals, or four for yen pairs: `1.125755`, `158.4285`, on a grid of half Schwab's quoted step, so a normal spread is about 26 steps.
- **A chart starts empty and stays what the desk has seen.** Schwab keeps no history for pairs, at any bar size. The chart says so. After a desk restart it starts empty again; the recording keeps the prices, and a replay shows them.
- **What Schwab doesn't give for pairs, in the instrument dialog too:** trades, sides, sizes, volume, a book, options. Its "last" is the midpoint of bid and ask, not a trade.
- **Pairs with no price today**, such as `USD/TRY` and `USD/INR`, go on the desk empty, and the Session stats panel says "Schwab had no live price when this was added". Pairs with a `#` have no quote and show details only.

## Also in this batch

- **The DOM footer** no longer mentions the NYSE and Nasdaq books on a future or a pair.
- **The futures report and protocol** are corrected: a Schwab chart added mid-session is not blank, and a contract's history before a roll is the front contract's.
- **`schwab-look`** no longer reads streams, since all its services feed live markets now.
- **Chart scaling on a pair:** the smallest manual price scale is lower than on other markets, so a real day on a wide pair fits. Other markets are unchanged.

## What changed

- `server/desk/schwab.mjs`: `forexFields`, `subPair`, `pairRef`, `pairRow`, `pairSearchRows`, `pollPairs`. The map of named markets (`futures`) is now `named`, and holds both.
- `src/core/instrument.mjs`: the grid rule for a pair. `src/core/session.mjs`, `src/core/calendar.mjs`: the `FX` table and its 17:00 close. `src/core/reference.mjs`, `src/core/capabilities.mjs`: a pair's contract, unit and capability rows.
- `server/desk/recorder.mjs`, `scripts/acceptance/lib/recording.mjs`: `FX_EUR_USD` reads back as `FX:EUR/USD`.
- `server/desk/keyframes.mjs`: the replay engine goes to version 22, since the session and instrument files changed. Results for existing markets are the same, but the desk rebuilds its saved seek points after this install, and seeks are slower until it has.
- `server/desk/service.mjs`: refuses a pair on any source but Schwab.
- `server/desk/gex.mjs`, `src/desk/context.ts`, `src/desk/instrument-info.ts`, `src/desk/dom.ts`, `src/desk/chart/chart.ts`, `src/desk/main.ts`: gamma's reason, the details dialog, the picker, the footer, the chart's note, the tooltip.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-forex.test.mjs` works its expected values by hand from Schwab's real replies of the morning of November 4.

**Seen on real data before building (24 pairs, stream and REST):** bid and ask have 5 decimals, or 3 for JPY and HUF, and every midpoint fits the desk's grid. Stream and REST agree on bid, ask, high and low. The stream's close is wrong on every pair sampled (EUR/USD 1.1599 against 1.11847), and its open differs slightly from REST's. Its tick is 0 for `USD/HKD`. `EUR/MXN#` and `USD/DKK#` have no quote. `USD/TRY`, `USD/TWD`, `USD/MYR` and `USD/INR` answer zeros. History is empty at 1 minute and daily. A name search finds no pairs.

**Not yet seen, until it is installed:** any of this running on the desk.

## Limits

- **No independent source to compare with.** The desk has no other spot currency feed. The nearest check is `6E` futures, which track `EUR/USD` with a small gap, not the same price.
- **The close's date is a rule.** Schwab sends it undated, and when it changes has not been watched. I saw `EUR/USD`'s close differ between the evening of November 3 and the morning of November 4, so it does change overnight. Until the desk has seen a change, its date may be a day off for a while around the change.
- **The session is TradeDesk's own table:** no holidays and no early closes.
- **Search is by code or pair, not by name.** Schwab's name search does not find pairs.
- **VWAP and volume-based studies have nothing to work on.** Schwab gives no volume for a pair.
- **A price with more decimals than the grid rounds** to it. None was seen on a live price; a close such as `1.340879` reads `1.34088`, off by at most 0.0000025, or 0.00025 on a four-decimal pair.
- **A pair priced too high for the grid is refused with the reason.** None was near it on November 4: of 54 quote currencies searched, Schwab lists none priced high enough to reach it (no IDR, VND, TZS, UGX or LBP pairs). The check runs when a pair is added, and only if Schwab answered.
- **The DOM ladder has no book for a pair,** so it shows only the bid, ask and last rows, and a spread of about 26 steps (measured on `EUR/USD` and `USD/JPY`; wider pairs are proportionally worse) needs about 13 rows each side: on a 30-row panel one side can fall off between recentres. The chart's bid and ask tags need a chart zoomed in far enough to separate them, as on any market.
- **"Trades" in Session stats counts price updates for a pair,** as it does for a Schwab stock. They are not trades. Not changed here.
- **The "no live price" note says what was true when the pair was added,** and does not follow it afterwards. A pair that goes quiet later says nothing.
- **A pair typed under a futures exchange** ends with "pick it from the list" over an empty list. Choose Currency pairs instead.

## Desk checklist

0. Open the picker on Rithmic: Currency pairs is not offered.
1. Add `EUR/USD` and `USD/JPY`; compare with `6E` and `6J` for direction and size of moves.
2. Bid, ask, last, high, low and open against Schwab's own REST quote.
3. A chart's candles build; the note about no history shows.
4. `USD/TRY`: on the desk, saying no live price. `XAU/USD`: refused with the reason.
5. A recording in `schwab/FX_EUR_USD`, its replay and a seek in it.
6. Across 17:00 New York: the new session, the open, the close and its date. Checked November 4: session, open and date right; the close is Schwab's figure and moved again that evening ([evening checks](2026-11-04-schwab-evening-checks.md)).
7. Remove each; everything else keeps running.
