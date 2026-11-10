# TradeDesk notes — current state

Rewrite this page in place. Keep it under about a page.

## Where things stand (2026-11-09)

- **Process reset (Kevin, 2026-11-09).** Kept all the code; moved the old process docs (PROJECT, STATUS, DECISIONS, RUNBOOK, handoffs, research) to [archive/process-2026-11](archive/process-2026-11/). The old 221-row feature checklist is [archive/process-2026-11/PROJECT.md](archive/process-2026-11/PROJECT.md): reference only, not a mandate.
- **The Nov 7 freeze is lifted** by this reset. **Desk checked live on 2026-11-09 evening:** it starts and runs, ES/NQ stream live from Rithmic, and Schwab connects and delivers quotes. GEX shows "not-cached" until a gamma panel is opened on a market; that's normal, not a fault.
- **Kevin's recurring chores** (Claude reminds him; it never does them itself): Schwab login every 7 days (`TradeDesk.cmd schwab-login`), and R|Trader Pro running and logged in with Allow Plug-ins for live futures.
- **Auto-start is off.** The Windows task `\TradeDesk\desk-autostart` is still disabled from the freeze, so the desk won't start by itself after a reboot until Kevin asks for it back.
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

## Decisions (Kevin, 2026-11-09)

- Prove the desk **alongside** building: use it in real sessions and fix stability, restart-recovery or live-data problems as they show up. No separate "prove first" phase.
- Auto-start stays **off**. Kevin starts the desk himself.
- The wingman may read Schwab data for Kevin's personal use.
- Claude deletes merged branches on GitHub on its own.

## Next (one at a time; Kevin picks the order; the end goal is in [VISION.md](VISION.md))

1. Fix the `$` / `/` symbol bug in `MarketDataRest.request()`.
2. Breadth board: the full list in VISION.md (incl. DIA). Nasdaq A/D only after it's tested during market hours.
3. Stock desk: a stock-focused layout.
4. Momo scanner and watchlist columns.
5. AI wingman: read-only connection.

## Open questions (decide when that module comes up)

- Float data: is Schwab's `marketCapFloat` usable, or is a paid source needed (FMP about $19–29/mo)?
- Real-time headlines: free option, or paid (about $99/mo)?
- Gamma levels: SPY → ES as well as QQQ → NQ?
- Journal: how thinkorswim trades get in (CSV export or Schwab account data, which needs Kevin's OK).
