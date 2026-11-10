# TradeDesk notes — current state

Rewrite this page in place. Keep it under about a page.

## Where things stand (2026-11-09)

- **Process reset (Kevin, 2026-11-09).** Kept all the code; moved the old process docs (PROJECT, STATUS, DECISIONS, RUNBOOK, handoffs, research) to [archive/process-2026-11](archive/process-2026-11/). The old 221-row feature checklist is [archive/process-2026-11/PROJECT.md](archive/process-2026-11/PROJECT.md): reference only, not a mandate.
- **The Nov 7 freeze is lifted** by this reset. Still disabled from the freeze: the Windows task `\TradeDesk\desk-autostart`. Re-enable it on Kevin's PC when he wants auto-start back.
- **Already built:** charts on Lightweight Charts 5.2 inside a dockview workspace (panels, popouts, saved layouts); 14 drawing tools (horizontal line/ray, trend, ray, vertical, rectangle, fib retracement and extension, channel, fan, text, measure, volume-profile range, reward/risk); studies (VWAP family, EMA/SMA, IB, developing POC/VA, naked POCs, profiles, Deep Delta, HTF candles, GEX levels); footprint, DOM, heatmap, MBO, tape, TPO; replay/recording, alerts, scanner, backtest, journal.
- **Not yet proven for daily live use** (old "V1"): full-session stability on live Rithmic, live-data correctness checks, recovery after a restart, and the Schwab book merge.

## Schwab API facts (live tests, 2026-11-09)

- Real-time quotes work for $TICK, $TRIN, $ADVN, $DECN, $VIX, $VXN, $TNX, $SPX, $COMPX, /ES and /NQ.
- 2 trading days of 1-minute history work for $TICK, $ADVN, $DECN, $VIX and $VXN.
- Quirks:
  - $ADD returns 0, so compute it as ADVN − DECN.
  - $TNX is the yield × 10.
  - `:CGI` symbols are invalid.
  - /ES and /NQ come back keyed as the front month (/ESZ26).
  - Breadth symbols come back typed EQUITY/IND.
  - VIX/VXN history ends at 14:59 CT.
- Not tested during market hours yet: $ADVNDC, $DECNDC and $TICKQ (zeros after hours), and whether $TICK updates every minute.
- Known bug: `MarketDataRest.request()` rejects `$` and `/` symbols (the probe went around it with `bounded_get`).

## Next (Kevin decides the order; the end goal is in [VISION.md](VISION.md))

1. Run the desk again and confirm it still works on live Rithmic and Schwab data.
2. Fix the `$` / `/` symbol bug, then add a breadth board panel ($TICK + cumulative TICK, ADD, VIX, VXN, TNX, and the SPY/RSP/IWM/QQQ/QQQE/SMH grid).
3. Add the stock-side momo scanner and watchlist columns, plus a read-only "wingman" connection so Claude can read the desk's data.
