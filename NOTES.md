# TradeDesk notes — current state

Rewrite this page in place. Keep it under 700 words. Claude trims it at the end of every working session.

## Where things stand (2026-11-13)

- **Process reset (Kevin, 2026-11-09).** All the code was kept; no project restart.
- **The desk runs live.** Rithmic (ES/NQ) and Schwab both connect. Not yet proven for daily use: a full session without trouble, live-data correctness, recovery after a restart, and the Schwab book merge.
- **Kevin's chores** (Claude reminds him, never does them): Schwab login every 7 days (`TradeDesk.cmd schwab-login`); R|Trader Pro running and logged in with Allow Plug-ins. Auto-start is off; Kevin starts the desk himself.
- **Built:** charts, 14 drawing tools, studies, footprint, DOM, heatmap, MBO, tape, TPO, GEX levels, watchlist, correlation, replay and recording, alerts, backtest, journal, nine watch panels (Regime, Anchors, Internals, Fear, Futures, Sectors, Themes, Macro, Mega-caps), and Filings, Halts and News panels.
- **Cleaned out 2026-11-10:** old scanner panel, acceptance robot, Python engine. Kept for a future scanner: `schwab-movers` and `schwab-screener` in `server/desk/service.mjs`.
- **Code map.** The desk is `desk.html`, `src/desk/`, `src/core/`, `server/desk/`, `scripts/desk/` and the Rithmic connector in `scripts/rithmic_bridge/`. The files directly in `src/` (including `src/main.ts`, `src/workspace.ts`, `src/desk.ts`) and the pages `index.html`, `workspace*.html`, `proof*.html` are the **older pre-desk app**: never put desk features there. `server/hub.mjs` hosts both.
- **Left in place on purpose (Kevin):** the pre-desk app (26 test files and the shared server depend on it), the early Rithmic test folders, the benchmark scripts.
- **Old wording in feature docs is history, not rules** ("acceptance", checklist rows like F08.06). The only rules are in [CLAUDE.md](CLAUDE.md).
- **Rule checks (2026-11-10).** `scripts/ci/check-rules.mjs` runs in the full check, for docs-only changes, and by itself before every commit and push: no order code, server local only, secrets out of git, word caps, no new pages. Lists: `scripts/ci/rules.json`; changing one needs Kevin’s OK. A new feature doc or top-level file must be added there.

## Schwab data (live-tested; full findings at the end of [the Schwab reference](docs/SCHWAB_TRADER_API_REFERENCE.md#live-test-findings))

- Quotes and 1-minute history work for $TICK, $TRIN, $ADVN, $DECN, $VIX, $VXN, $TNX, $TYX, /ES, /NQ, /RTY, /YM, /CL, /GC, /BTC, /ZN and /6E.
- $TNX and $TYX stop at 2:00 PM CT. $DXY, /DX and 2-year yields are invalid.
- Nasdaq breadth uses Schwab.com names, not thinkorswim names: $TICQE, $ADVQE, $DECQE, $TRIQE, $UVOQE, $DVOQE, $VOLQE. Their history is today only.
- Ask for history with start and end dates, never a "period".
- $ADD returns 0 (use ADVN − DECN); $TNX and $TYX are the yield × 10.
- Not tested: live streaming of `$` names.
- Check live numbers through the running desk (`schwab-look`).

## Decisions (Kevin)

- Prove the desk alongside building; no separate "prove first" phase.
- Scanner parked (2026-11-13): thinkorswim's stays. Schwab's API has only top-10 lists and no filters ([findings](docs/SCHWAB_TRADER_API_REFERENCE.md#live-test-findings)). Float is free from Schwab (`marketCapFloat`, in shares).
- Working habits (2026-11-10): one job per thread; every change reported with what was and was not checked.
- Chart gamma levels (2026-11-11): NQ from QQQ, ES from SPY, always; NDX/SPX route off.
- Themes (2026-11-12): one fund per theme; Kevin’s own stock baskets later, quantum first.
- Mega-caps (2026-11-13): every stock counts once; a version weighted by index size is a later pass.

## Next (each starts with a planning talk)

1. **Watch panels.** In real-session trial. Unseen: Macro and Mega-caps on a weekend. Open: the exchange calendar ends 2028-01-02 (crypto futures 2027-01-03; 2027 times not yet re-read against CME's page); Nasdaq VOLD shows "bad data" (Schwab's up volume is junk; estimate undecided).
2. **News, filings, halts and calendars.** Filings, Halts and News panels built 2026-11-13; first live week is the test (delays and Schwab's halt flag logged). News sounds only for press releases on Kevin's stocks; Benzinga's feed and FinancialJuice stay off until Kevin decides (terms unclear). Next: calendars. The DayTradingStrategies scanner and X stay in the browser; no site allows panel display.
3. **AI wingman.** Read-only.
- Later: a card for the stock on the chart (float, volume against average, distance from the high); premarket high/low chart lines; Kevin's small desk tweaks; keep Rithmic's own error text in the desk log.

## Open questions (decide when that module comes up)

- Real-time headlines: Alpaca's free stream, once Kevin opens the account; paid about $37 (screen only) or $99/mo.
- Journal: how thinkorswim trades get in (CSV export, or Schwab account data with Kevin's OK).
