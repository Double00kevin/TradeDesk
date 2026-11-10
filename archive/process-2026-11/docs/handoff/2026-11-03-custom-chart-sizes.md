# November 3, 2026 — Custom chart sizes put prices and volume in the right bar (`fix/custom-chart-sizes`)

Kevin: "Yes, fix it too", about the fault on custom Rithmic charts found while building [deeper history](2026-11-03-schwab-history.md).

## The fault

A chart turns the feed's rows into its own bars, and each row lands whole in one chart bar. Feeds line their bars up with the clock, while a chart bar counts from the session open unless its size divides the hour. So a row could cross a chart bar's edge and put its prices and volume in the wrong bar.

**Measured on Rithmic ES, November 3.** A chart above 60 minutes was sent 60-minute rows, whatever its size. And rows at 25, 40, 45 and 50 minutes start on the clock: the first 45-minute row starts 15 minutes after the 17:00 Chicago open, so it runs across a chart bar's edge. Seven-minute rows happened to line up that day.

**Affected on Rithmic and the simulator:** history on charts at sizes that do not divide the hour, such as 7, 25, 40, 45, 50, 65, 75, 90 and 100 minutes, and also multiples of the hour on Eurex, which opens at 01:10. Sizes that divide the hour (1 to 6, 10, 12, 15, 20, 30, 60) were not affected, nor were multiples of the hour on opens that are on the hour. Schwab charts were already right from PR #143 and ask for the same bars as before.

## What you see

Those charts' history now comes out right. Nothing changes on the sizes that were not affected. A size that asks for smaller bars loads more rows: a 7-minute Rithmic chart at 60 days now sends the same request a 1-minute chart at 60 days already sends. How long that takes was not measured.

**After installing, reload the desk tabs.** A tab still running the old page keeps asking the old way until it reloads, and on Schwab a 75-minute chart in such a tab would get 30-minute bars.

On Schwab markets, the menu's 120 and 250 days say the window pauses while they load.

## What changed

- `src/desk/panels/chart-panel.ts`: `historyPeriod` asks for the largest bar that divides the chart's size, the hour and, where the chart counts from the session open, the open's minutes past the hour. 45 asks for 15, 75 for 15, 120 for 60, 7 for 1, and from Eurex's 01:10 open 45 asks for 5. It is used by chart history, joined symbols and continuous series.
- `server/desk/service.mjs`, `server/desk/schwab.mjs`: the `chartMinutes` field from PR #143 is gone, because the period now divides the chart's size on every feed.
- `docs/STUDIES.md`: "history row". The comment on `historyFrequency`: what the comparison showed.

## Checks

The local gate and the review are reported on the PR. Tests walk every size from 1 to 1,439 minutes: the period divides the size and the hour, and Schwab's bar divides the size. Bars built from clock-aligned rows are compared with the true answer in open, high, low, close and volume, at 45 and 75 minutes from CME's open and at 45, 75, 90 and 120 from Eurex's. No test covers the continuous-series path.

**Compared on real data before building, Rithmic ES over 4 days, against the sum of its 1-minute rows:** at 2, 3, 4, 5, 6, 10, 12, 15, 20, 30 and 60 minutes, price, volume and buy and sell sides all matched, in every one of 4,953 bars, with every row on the clock grid. Those are all the sizes this asks Rithmic for on CME's open. Eurex was not compared: Rithmic lists its contracts, but asked for bars on `FDAX1226`, `FDAXZ6`, `FESXZ6` and `FGBLZ6` it returned none, so Eurex sizes rest on the rule and the tests.

**Schwab, over 8 days:** prices identical in 5,986 bars; volume a few shares higher in 508 of them, at most 7 shares or 0.0014% where measured, and never lower.

## Limits

- A saved chart's history on these sizes changes when it reloads, because it was wrong before. Anything worked out from those bars earlier, such as notes or backtests, may differ.
- **A replay can still be off.** A fresh replay holds its first recorded event as its session start until the first print, and if history arrives before that print, its bars count from that time, seconds included. Simulated with first events at 17:00:27 and 17:03:27: at most about 3.6% of volume in the wrong bar at 45 to 240 minutes, and up to about 7% on small sizes such as 8 minutes. This is older than this change. The request takes the open from its own end time, so a replay asks for the same bars as a live chart.
- **A chart left open across a session roll can count some volume twice.** On sizes that do not divide a day, the last history bar can overlap the first live bar. Modelled, not seen on the desk: on about 178,000 in total, 818 extra at 75 minutes, down from 3,821, and 2,201 at 50 and 100 minutes. Older than this change, and not fixed here.
- **Failures are quiet.** If a large history request times out after 5 minutes, the chart shows no history and no message; if the feed ends early, it shows fewer bars.
- The window's pause at 60, 120 and 250 days was measured on one 5-minute footprint chart: about 2, 4 and 16 seconds, once. Zooming across that many bars and reopening a saved layout at 250 days are not tested.

## Desk checklist

1. A 45 and a 75-minute ES chart: history bars equal the sum of the 1-minute bars over the same stretch.
2. A 5, 15 and 60-minute ES chart are unchanged.
3. Five, 15 and 30-minute SPY charts still reach back as before.
