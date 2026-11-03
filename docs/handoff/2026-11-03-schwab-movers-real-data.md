# November 3, 2026 — Movers and ETF value corrected from real Schwab data (`fix/schwab-movers-real-data`)

The first look at real Schwab data after installing the [first batch](2026-11-03-schwab-capabilities-1.md) (PR #139, 13:06 CT) disproved parts of what that batch had built from the documentation.

## What real data showed

Measured through the desk at about 13:07 CT.

| Item | What the documentation led to | What Schwab sent |
|---|---|---|
| Movers percent change | a percent | a fraction: INTC up 0.305 from 59.97 came as 0.005086, so +0.51% showed as +0.01. Option rows too: a SPY call down 0.895 from 1.785 came as -0.50140056. The REST list also read as a fraction (0.0049), though its raw field name was not seen. |
| Movers `totalVolume` | the symbol's volume for the day | on the volume and trades sorts, the same number on every row (24,009,993 across a 5 minute list), the total the share is worked from: 811,157 / 24,009,993 = 3.378%. On the percent sorts it equalled the row's own `volume`. |
| Movers `volume` | volume in the window | the symbol's own, as documented. All day, INTC 91.18 M against 91.30 M in its own quote seconds later. |
| ETF indicative value | returned with `indicative=true` | not returned for SPY or QQQ. Asked for by name, `$SPY.IV` answers (755.962). |
| Option movers | real rows | `OPTION_ALL` by percent down came back as rows with the symbol `N/A` and zeros. |
| "Avg % volume" | delivered | nothing, on `$SPX` and `NYSE` all day and `EQUITY_ALL` 5 minutes, in market hours, while the other sorts answered in about a second. |

## What you see

- **Movers:** Change % reads as a percent. Volume is the symbol's own in the chosen window, and the "In window" column is gone because it was the same thing. `N/A` rows are left out. If Schwab sends only those, the table says no movers and "Scan these" is hidden.
- **Movers from the REST list** (when the stream has sent nothing): expected to read the same percent and own volume, with trades and share filled in. That depends on Schwab's REST reply using the stream's field names, which checklist item 5 settles.
- **ⓘ on an ETF:** the ETF indicative value section appears.

## What changed

- `server/desk/schwab.mjs`: `screenerRecord`, `normaliseMovers`, `details`.
- `src/desk/panels/scanner-panels.ts`: the columns.

## Checks

The local gate and the review are reported on the PR. `tests/desk-schwab-market-data.test.mjs` now uses the INTC row Schwab really sent, worked by hand, and drives the real Movers dialog under the fake browser: columns, the percent, an empty list emptying the table and hiding "Scan these". The REST test row uses the stream's field names, which is an expectation: the desk returns only its own cleaned-up row, so the live reply showed only that `direction` was absent and the change was a 4-decimal fraction.

## Seen working on real data before this correction

ⓘ sections (Instrument, Company, Regular session, Extended hours, Quote, Fundamentals, Company fundamentals). Movers rows refreshing about every 5 seconds. Option movers. The option book dialog with levels and participants on SPY and QQQ, so the account does include it.

## Limits

- **"Avg % volume" stays in the list but Schwab sent nothing for it.** The dialog says so. Left in because the documentation lists it; it may answer at another time. Not proven either way.
- **The REST list's real field names are not proven until checklist item 5.** If its reply uses the documented `change` and `totalVolume` instead, those two defects remain on that path only, which is used when the stream has sent nothing.
- A list with no rows at all has not been seen on real data. The dialog test covers it at open and on a refresh, and an all-`N/A` record reads as an empty list.
- An `OPTIONS_BOOK` record with no sides would read as an empty book. None was seen.
- The extra `$SPY.IV` request has no time limit of its own, like the two other requests behind the ⓘ dialog. If it hung, the dialog's sections would give way to an error after 20 seconds. Not seen.

## Desk checklist

1. Movers on `$SPX`: Change % for a symbol equals Net Percent Change in that symbol's ⓘ Quote section, within the seconds between them.
2. Movers all day: a symbol's Volume equals Total Volume in its ⓘ Quote section, within the seconds between them.
3. ⓘ on SPY shows the ETF indicative value. QQQ has none: Schwab has no quote for `$QQQ.IV`.
4. Movers on `OPTION_ALL` by % down shows real symbols or says no movers, never `N/A`.
5. The REST list, asked for directly (`schwab-movers`, since the dialog uses it only when the stream is silent): Volume differs by row and matches each symbol's Total Volume, and Change % matches its Net Percent Change.

## Checked live after install (13:27 CT)

Items 1 to 5 passed on the volume sort, all day. Differences between a mover and its quote followed the price moving in the seconds between them; PLTR, at one price in both, read -2.285 in both. `OPTION_ALL` by % down came back as an empty list.

Found by that check: the REST list came back in the same order for every sort and window tried on six indexes, so a dialog using it could be titled "% up" over a list in volume order. The [next batch](2026-11-03-schwab-look.md) says so in the dialog.
