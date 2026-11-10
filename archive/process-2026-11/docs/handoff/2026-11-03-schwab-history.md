# November 3, 2026 — Deeper chart history from Schwab's bigger bars (`feat/schwab-history`)

Step 2 of 4 of the remaining Schwab work ([samples](2026-11-03-schwab-samples.md)). The desk asked Schwab for 1-minute bars whatever the chart's size, and Schwab keeps those for only about six weeks.

## What you see

- **Charts on a Schwab market:** a 5-minute chart now asks for 5-minute bars, a 15-minute one for 15, and so on, using the largest of 5, 10, 15 and 30 that divides the size evenly: a 75-minute chart uses 15, a 60-minute one 30. Sizes that none divides (2, 3, 7, 78 minutes) still use 1-minute bars.
- **More days to choose:** the chart's menu adds 120 and 250 days on a Schwab market, and the settings go up to 260. Other feeds stay at 60. A chart set long and moved to another feed asks for 60.
- **How far back, measured on SPY:** 1 minute to September 22, 5 minutes to April 16, and 10, 15 and 30 minutes to February 17. A chart shows what its bars reach, with no note: a 1-minute chart set to 120 days shows the six weeks Schwab has, and a 25-minute chart, on 5-minute bars, reaches April.
- **Instrument picker:** `/ES` lists the E-mini first, once each. Schwab's list also held the Euro/Swedish Krona future `/ESK` and listed `/ESZ26` twice.

## What changed

- `server/desk/schwab.mjs`: `historyFrequency`, `history` and `bars`; the search tidy.
- `src/desk/panels/chart-panel.ts`: the menu, the setting and `intradayHistoryDays`.

## Checks

The local gate and the review are reported on the PR. Tests cover the frequency chosen, the request sent, the row's length and the chart bars built from such rows.

**Compared on real data before building:** SPY on two days and META and QQQ on one, the first and last bars of the day at 5, 10, 15 and 30 minutes, against the sum of Schwab's own 1-minute bars: price and volume matched, 32 of 32. These are bars at each end of a day, in extended hours, so the regular session has not been compared. The live check compares a whole week.

## Limits

- **Schwab answers whole days:** asked for a five-minute window, it returned the whole day, at every bar size. The chart handles this already for 1-minute bars, and nothing changes there.
- **Replies stop near 40,000 bars.** Asking further back returns the newest 40,000.
- **A long history may slow a chart.** 250 days of 5-minute bars is about 40,000 bars. Not measured until the live check.
- **Rithmic has this bar-size fault today, by reading the code.** A custom Rithmic chart above 60 minutes that 60 does not divide, such as 75 minutes, gets 60-minute rows, so prices and volume can land in the wrong bar. Left unchanged here and raised with Kevin; not run.
- Rithmic charts are unchanged. Studies that read per-price data have none on Schwab, as before.

## Desk checklist

1. A 5-minute SPY chart set to 120 days reaches about April and draws without trouble.
2. A week of 5, 15 and 30-minute bars from `bars` equals the sum of the 1-minute bars.
3. A 1-minute SPY chart is unchanged.
4. Rithmic ES is unchanged, and its menu has no 120 or 250.
5. Picker: `/ES` lists `/ESZ26` first, once.
