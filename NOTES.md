# TradeDesk notes — current state

Rewrite this page in place. Keep it under 700 words. Claude trims it at the end of every working session.

## Where things stand (2026-11-15)

- **The desk runs live.** Rithmic and Schwab both connect. Not yet proven for daily use: a full session without trouble, live-data correctness, recovery after a restart, and the Schwab book merge.
- **Rithmic re-login (2026-11-14).** After a drop the desk re-asks for books still "rebuilding". Unproven live: `server.log` should show "asked again for", then "order books ready 13/13"; else Disconnect → Connect.
- **Kevin's chores** (Claude reminds him, never does them): Schwab login every 7 days (`TradeDesk.cmd schwab-login`); R|Trader Pro running and logged in with Allow Plug-ins. Auto-start is off; Kevin starts the desk.
- **Built:** charts, 14 drawing tools, studies, footprint, DOM, heatmap, MBO, tape, TPO, GEX levels, watchlist, correlation, replay and recording, alerts, backtest, journal, nine watch panels, Filings, Halts, News and Calendar panels, and the Stock card.
- **Code map.** The desk is `desk.html`, `src/desk/`, `src/core/`, `server/desk/`, `scripts/desk/` and the Rithmic connector in `scripts/rithmic_bridge/`. The files directly in `src/` and the pages `index.html`, `workspace*.html`, `proof*.html` are the **older pre-desk app**: never put desk features there. `server/hub.mjs` hosts both.
- **Left in place on purpose (Kevin):** the pre-desk app (26 test files and the shared server depend on it), the early Rithmic test folders, the benchmark scripts.
- **Old wording in feature docs** ("acceptance", rows like F08.06) is history; rules are in [CLAUDE.md](CLAUDE.md).
- **Rule checks.** `scripts/ci/check-rules.mjs` runs before every commit and push; its lists are in `scripts/ci/rules.json` (changing one needs Kevin’s OK). A new feature doc or top-level file must be added there.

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
- Scanner parked (2026-11-13): thinkorswim's stays. Schwab has only top-10 lists ([findings](docs/SCHWAB_TRADER_API_REFERENCE.md#live-test-findings)).
- Stock card (2026-11-14). Float; pace RVOL (20 sessions) beside volume ÷ the 3-month average; distance from today's and the 52-week high. Green pass per momo rule, a miss stays grey. Premarket: volume, pace, gap, premarket high. After the close: day and after-hours change apart. Lines: halt, filing, headline, next earnings. No short interest (Schwab sends 0). Futures: "stocks only". Monday: check Schwab's live day high against the bars.
- Working habits: one build per conversation; Claude leads, helper agents do bounded pieces; every change reported with what was and was not checked.
- Chart gamma levels (2026-11-11): NQ from QQQ, ES from SPY, always; NDX/SPX route off.
- Themes (2026-11-12): one fund per theme; Kevin’s own stock baskets later, quantum first.
- Mega-caps (2026-11-13): every stock counts once; a version weighted by index size is a later pass.
- Journal (2026-11-15): Kevin imports a CSV each evening; no Schwab account data. The thinkorswim Account Statement preset ([formats](docs/JOURNAL.md#presets)) has never seen a real file: check his first export in the preview.

## Next (each starts with a planning talk)

1. **Watch panels.** Open: the exchange calendar ends 2028-01-02 (crypto futures 2027-01-03; 2027 times not yet re-read against CME's page); Nasdaq VOLD shows "bad data" (Schwab's up volume is junk; estimate undecided).
2. **News, filings, halts, calendars.** First live week from 2026-11-16. News sounds only for press releases on Kevin's stocks; Benzinga's feed and FinancialJuice stay off. The DayTradingStrategies scanner and X stay in the browser.
3. **Stock card.** Untested live.
4. **AI wingman.** Read-only.
- Later: premarket high/low chart lines; event times on charts (shelved 2026-11-14; all futures and stocks when built); Kevin's small desk tweaks.

## Open questions (decide when that module comes up)

- Real-time headlines: Alpaca's free stream, untested (needs Kevin's account; Benzinga only; free terms unconfirmed); test it beside the current feeds. Paid: about $37 (screen only) or $99/mo.
