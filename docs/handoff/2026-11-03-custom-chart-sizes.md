# November 3, 2026 — Custom chart sizes put prices and volume in the right bar (`fix/custom-chart-sizes`)

Kevin: "Yes, fix it too", about the fault on custom Rithmic charts found while building [deeper history](2026-11-03-schwab-history.md).

## The fault

A chart turns the feed's rows into its own bars, and each row lands whole in one chart bar. Feeds line their bars up with the clock, while a chart bar counts from the session open unless its size divides the hour. So a row could cross a chart bar's edge and put its prices and volume in the wrong bar.

**Measured on Rithmic ES, November 3.** A chart above 60 minutes was sent 60-minute rows, whatever its size. And rows at 25, 40, 45 and 50 minutes start on the clock: the first 45-minute row starts 15 minutes after the 17:00 Chicago open, so it runs across a chart bar's edge. Seven-minute rows happened to line up that day.

**Affected:** historic bars on charts at sizes that do not divide the hour, such as 7, 25, 40, 45, 50, 65, 75, 90 and 100 minutes. Bars built from live data were not affected. Sizes that divide the hour (1 to 6, 10, 12, 15, 20, 30, 60) were not affected, nor were multiples of 60.

## What you see

Those charts' history now comes out right. Nothing changes on the sizes that were not affected. A size that asks for smaller bars loads more rows and a little slower.

On Schwab markets, the menu's 120 and 250 days say the window pauses while they load.

## What changed

- `src/desk/panels/chart-panel.ts`: `historyPeriod` asks for the largest bar that divides both the chart's size and the hour. 45 asks for 15, 75 for 15, 120 for 60, 7 for 1. It is used by chart history, joined symbols and continuous series.
- `server/desk/service.mjs`, `server/desk/schwab.mjs`: the `chartMinutes` field from PR #143 is gone, because the period now divides the chart's size on every feed.
- `docs/STUDIES.md`: "history row". The comment on `historyFrequency`: what the comparison showed.

## Checks

The local gate and the review are reported on the PR. Tests walk every size from 1 to 1,439 minutes: the period divides the size and the hour, and Schwab's bar divides the size. Bars built from clock-aligned rows are compared with the true answer at 45 and 75 minutes.

**Compared on real data before building, Rithmic ES over 4 days, against the sum of its 1-minute rows:** at 5, 6, 10, 15, 20, 30 and 60 minutes, price, volume and buy and sell sides all matched, in every one of 1,737 bars, with every row on the clock grid.

**Schwab, over 8 days:** prices identical in 5,986 bars; volume a few shares higher in 508 of them, at most 7 shares or 0.0014% where measured, and never lower.

## Limits

- A saved chart's history on these sizes changes when it reloads, because it was wrong before. Anything worked out from those bars earlier, such as notes or backtests, may differ.
- A session open that is not on the bar's grid would still cross. CME's 17:00 and 08:30 and the stock open at 04:00 are on every grid used here. Others are not checked.
- The window's pause at 60, 120 and 250 days was measured on one 5-minute footprint chart: about 2, 4 and 16 seconds, once. Zooming across that many bars and reopening a saved layout at 250 days are not tested.

## Desk checklist

1. A 45 and a 75-minute ES chart: history bars equal the sum of the 1-minute bars over the same stretch.
2. A 5, 15 and 60-minute ES chart are unchanged.
3. Five, 15 and 30-minute SPY charts still reach back as before.
