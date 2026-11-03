# November 2, 2026 — the short-minute repair merged and installed (`docs/install-short-minute`, docs only)

## Visible outcome

The Alpaca short-minute repair ([handoff](2026-11-02-fix-alpaca-short-minute.md)) is on the live desk since **20:28 CT**. Nothing looks different on screen. It has **not been seen working yet**: stocks are closed, so no short minute can happen before Tuesday's pre-market.

## What was merged

[PR #135](https://github.com/Double00kevin/TradeDesk/pull/135): merge c65f6d2521d98bf0a9febedc513210d07ca29a90, pinned to the reviewed head 4b4d74d3ff610e156c64bd4a0a2813852ab439bf. Local gate PASS on that head (1,689 cases, known 9, unexpected 0); four fresh reviews on successive heads and two Codex threads fixed, answered and resolved. High-risk class: Kevin's deployment decision, "Yes, install tonight" (November 2, about 20:24 CT), after being told the cost (about ten seconds down, a ten-second hole in the recorded futures book, trades back-filled).

## The install

Script `runtime\claude-evidence\deploy-main-20261102b\install.ps1`: the 13:14 CT script with only the two commit pins and the evidence paths changed (diff checked by a fresh read-only reviewer: ready to execute). Precheck pass at 20:25 CT; no UI, helper or bridge rebuild.

| Step | Time (CT) |
|---|---|
| Stop issued → clean | 20:27:52.4 |
| Fast-forward 6fb1eff → c65f6d2 | inside the stop |
| Detached start issued | 20:27:58.1 |
| Hub healthy (pid 31984; Rithmic, Schwab, Alpaca connected; recorder 0 failures) | 20:28:01.1 |
| Stop → healthy | **8.7 s** (desk down 5.6 s) |

Recording interruption on the 13 measured CME futures, from the live store (`restart-gap.json`): 8.7 s to 12.1 s (ES 10.0 s; NQ, MES and MNQ 8.7 s; 12.1 s on ESH7, a quiet back month). The stocks recorded no line near the stop: market closed, nothing to lose. Trades are back-filled after a reconnect; the book is not.

## Checks actually run after the install

- `state.json`: state `installed`, no error. Hub pid 31984, bridge 41968, R|Trader Pro 26796 unchanged, `desk-autostart` Ready.
- `/api/desk/observability` at 20:28 and 20:30 CT: three sources connected, Alpaca on `iex`, recorder growing with 0 failures, 0 stalls, 22 markets, `server.err.log` empty.
- HEAD = origin/main at install = c65f6d2, clean, on main.

## Limits

Not seen: a short minute repaired on the live stream, a late print dropped, a repair waiting through a reconnect. Those rest on the tests and the real-minute fixture until Tuesday's session.

## Desk checklist (Claude, Tuesday November 3 during market hours)

1. `runtime\desk\server.log`: after an `alpaca bar check` line saying the desk fetches that minute back, a line `alpaca short minute … the bar said N missing, inserted N` about five seconds later. The first minute after a desk start asks too; inserting little there is normal.
2. At the close, re-run the day's comparison (`runtime\claude-evidence\alpaca-gap-20261102\gap-scan.mjs` takes the day, the symbol and an output file): add its `live` and `hist` columns and compare with Alpaca's bars, minute by minute.
3. No "history failed" on a stock chart because of a repair.
4. Before the open, start a one-a-second ping of the router and a public address, written to a log (not built yet). At the close, line it up with the late seconds, to settle line against Alpaca (a copy of `gap-sec.mjs`, whose date is fixed in the script).
