# TradeDesk notes — current state

Rewrite this page in place. Keep it under 700 words. Claude trims it at the end of every working session.

## Where things stand (2026-11-16)

- **The desk runs live.** Rithmic and Schwab both connect. Not yet proven for daily use: a full session without trouble, live-data correctness, recovery after a restart, and the Schwab book merge.
- **Rithmic re-login (2026-11-14):** after a drop the desk re-asks for missing books. Unproven live (`server.log`: "asked again for", then "order books ready").
- **Kevin's chores** (Claude reminds him, never does them): Schwab login every 7 days (`TradeDesk.cmd schwab-login`); R|Trader Pro running and logged in with Allow Plug-ins. Auto-start is off; Kevin starts the desk.
- **Built:** the trade widgets (charts, drawing tools, studies, footprint, DOM, heatmap, tape, GEX, replay, alerts, backtest, journal), nine watch panels, Filings, Halts, News and Calendar panels, the Stock card.
- **Code map.** The desk is `desk.html`, `src/desk/`, `src/core/`, `server/desk/`, `scripts/desk/` and the Rithmic connector in `scripts/rithmic_bridge/`. The files directly in `src/` and the pages `index.html`, `workspace*.html`, `proof*.html` are the **older pre-desk app**: never put desk features there. `server/hub.mjs` hosts both.
- **Left in place on purpose (Kevin):** the pre-desk app (tests and the shared server depend on it), early Rithmic test folders, benchmark scripts.
- **Rule checks.** `scripts/ci/check-rules.mjs` runs before every commit and push; its lists are in `scripts/ci/rules.json` (changing one needs Kevin’s OK). A new feature doc or top-level file must be added there.

## Schwab data (live-tested; full findings at the end of [the Schwab reference](docs/SCHWAB_TRADER_API_REFERENCE.md#live-test-findings))

- Quotes and 1-minute history work for $TICK, $TRIN, $ADVN, $DECN, $VIX, $VXN, $TNX, $TYX, /ES, /NQ, /RTY, /YM, /CL, /GC, /BTC, /ZN and /6E.
- $TNX and $TYX stop at 2:00 PM CT. $DXY, /DX and 2-year yields are invalid.
- Nasdaq breadth uses Schwab.com names, not thinkorswim names: $TICQE, $ADVQE, $DECQE, $TRIQE, $UVOQE, $DVOQE, $VOLQE. Their history is today only.
- $ADD returns 0 (use ADVN − DECN); $TNX and $TYX are the yield × 10.

## Decisions (Kevin)

- Scanner parked (2026-11-13): thinkorswim's stays. Schwab has only top-10 lists ([findings](docs/SCHWAB_TRADER_API_REFERENCE.md#live-test-findings)).
- Stock card (2026-11-14): no short interest (Schwab sends 0); futures show "stocks only".
- Stock charts (2026-11-16): volume from Schwab minute bars; snapshot books not stale; regime unproven. Restarts empty the heatmap. Moomoo: parked (Kevin).
- Working habits: one build per conversation; Claude leads, helpers do bounded pieces; every change reported with what was checked and not. Claude acts only when Kevin messages it. **Project paused (Kevin, 2026-11-16):** desk stopped; the 5:45 AM check (`tradedesk-morning-check`) is switched off.
- Chart gamma levels (2026-11-11): NQ from QQQ, ES from SPY, always; NDX/SPX route off.
- Themes (2026-11-12): one fund per theme; Kevin’s own stock baskets later, quantum first.
- Alpaca live headlines (2026-11-15): seventh News source, free, always connected, silent; keys in `.env.alpaca`. A one-minute check brings the third that never come live (2026-11-16).
- Journal (2026-11-15): live trades will come from Schwab positions and fills, read-only (reader built; panel not yet); the evening CSV stays for history ([formats](docs/JOURNAL.md#presets); its thinkorswim preset has never seen a real file).

## Next (each starts with a planning talk)

1. **Watch panels.** Open: the exchange calendar ends 2028-01-02 (crypto futures 2027-01-03; 2027 times not yet re-read against CME's page); Nasdaq VOLD shows "bad data" (Schwab's up volume is junk; estimate undecided).
2. **News, filings, halts, calendars.** Left as is (Kevin, 2026-11-16): no more news work unless he asks. News sounds only for press releases on Kevin's stocks; Benzinga's feed and FinancialJuice stay off. The DayTradingStrategies scanner stays in the browser. Stock Trader Network's X posts are hidden. X Squawk benched (2026-11-15): 20 accounts and token in `.env.x*`; weekdays 5:00 AM to 7:00 PM CT, about $21/mo; never passed to an AI.
3. **Stock card.** In trial.
4. **AI wingman.** On request, against Kevin's rules file (`runtime/desk/kevin-rules.md`); no balances, account numbers or X posts. Built 2026-11-15 ([views, connector](docs/SNAPSHOT_API.md#desk-views-view-the-ai-wingman-kevin-2026-11-15)): the summary covers every panel, his rules and share size; Schwab positions and fills, his trading account only (reads, never orders); Claude reads it through `scripts/desk/wingman-mcp.mjs`, Grok the same address. A first positions ask waits up to 8 s for a fresh read. Shelved (Kevin, 2026-11-15): the desk checking his setup checklists; asking Rithmic (only matters for futures).- Later: premarket high/low chart lines; event times on charts (shelved); Kevin's small desk tweaks.

