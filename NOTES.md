# TradeDesk notes — current state

Rewrite this page in place. Keep it under about a page.

## Where things stand (2026-11-09)

- **Process reset (Kevin, 2026-11-09).** Kept all the code; moved the old process docs (PROJECT, STATUS, DECISIONS, RUNBOOK, handoffs, research) to [archive/process-2026-11](archive/process-2026-11/). The old 221-row feature checklist is [archive/process-2026-11/PROJECT.md](archive/process-2026-11/PROJECT.md): reference only, not a mandate.
- **The Nov 7 freeze is lifted** by this reset. **Desk checked live on 2026-11-09 evening:** it starts and runs, ES/NQ stream live from Rithmic, and Schwab connects and delivers quotes. GEX shows "not-cached" until a gamma panel is opened on a market; that's normal, not a fault.
- **Kevin's recurring chores** (Claude reminds him; it never does them itself): Schwab login every 7 days (`TradeDesk.cmd schwab-login`), and R|Trader Pro running and logged in with Allow Plug-ins for live futures.
- **Auto-start is off.** The Windows task `\TradeDesk\desk-autostart` is still disabled from the freeze, so the desk won't start by itself after a reboot until Kevin asks for it back.
- **Already built:** charts on Lightweight Charts 5.2 inside a dockview workspace (panels, popouts, saved layouts); 14 drawing tools (horizontal line/ray, trend, ray, vertical, rectangle, fib retracement and extension, channel, fan, text, measure, volume-profile range, reward/risk); studies (VWAP family, EMA/SMA, IB, developing POC/VA, naked POCs, profiles, Deep Delta, HTF candles, GEX levels); footprint, DOM, heatmap, MBO, tape, TPO; watchlist, correlation, replay/recording, alerts, backtest, journal.
- **Old scanner panel removed (2026-11-10).** It could only scan markets the desk had fully opened (60 at most) and had no momo columns, so Kevin chose to start a scanner from scratch if one is built; until then he uses thinkorswim's. Kept behind the scenes, unused: the Schwab movers connection (`schwab-movers` and `schwab-screener` in `server/desk/service.mjs`), top 10 per list.
- **Old acceptance robot retired (2026-11-10).** The click-through checker and its 18 test files are in [archive/process-2026-11/acceptance-robot](archive/process-2026-11/acceptance-robot/) (history; it will not run from there). The everyday full check no longer enforces the old checklist. Five of its independent readers stay as test helpers in `tests/helpers/independent/`. Still in the desk, harmless: the read-only `?acceptance=1` page hook, which Claude uses to look at the desk without disturbing Kevin's screen.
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
- **Market-hours check (2026-11-10, 10:50 CT, two quotes 67 s apart):**
  - $TICK updates live (204 → 194, new timestamp), and so do $ADVN and $DECN. Also live: $TRIN, $UVOL and $DVOL (NYSE up/down volume).
  - **Nasdaq breadth works under Schwab.com names, not thinkorswim names** (Kevin's tip, tested live 11:00 CT, two quotes a minute apart, all moving): $TICQE (TICK), $ADVQE (advancers), $DECQE (decliners), $TRIQE (TRIN), $UVOQE (up volume), $DVOQE (down volume), $VOLQE (total volume). Also live: $TICA (AMEX TICK).
  - **History needs start and end dates, not a "period"** (tested 11:19 CT). Asked with `startDate`/`endDate`, 1-minute history is current to the minute for every name. Asked with `period`, it stops at the previous close and the Nasdaq names come back empty. The desk's own chart requests already use dates.
  - How far back, 1-minute: $TICK about 43 days (13,232 bars). The Nasdaq names give **today only**, starting 6:00 CT, however far back is asked, and have no daily bars. Earlier days for Nasdaq must come from the desk's own recording.
  - Dead names (recognised but 0, or invalid): $ADVNDC, $DECNDC, $TICKQ, $ADVN/Q, $DECN/Q, $TICK/Q, $TRINQ, $UVOLQ, $DVOLQ, $TICT, $TICSE, $ADVT, $ADVQ, $DECQ, and $UNCQE and $ISSQE (on Schwab's old symbol list, but the API says invalid).
  - Not tested: whether live streaming (`LEVELONE_EQUITIES`) carries the Nasdaq names. The desk refuses to subscribe `$` names today, so testing it is a code change for the breadth board planning talk.
- **No symbol bug in the desk** (checked 2026-11-09): the running desk (`server/desk/schwab.mjs`) already takes `$` and `/` symbols. Asked live through its `schwab-look` command, it returned quotes for $TICK, $ADVN, $VIX, $TNX, /ES and /NQ and 391 one-minute $TICK bars. The refusal was in the old Python probe tool, which the desk never used.
- **Old Schwab Python tools removed (2026-11-10):** the early probe, capture and login tools and their tests are gone; `server/desk/schwab.mjs` and `scripts/desk/schwab-login.mjs` are the only Schwab code. Check live Schwab numbers through the running desk (`schwab-look`).
- **Stale docs archived (2026-11-10):** the old Schwab capture/connection docs, DASHBOARD_DESIGN, DASHBOARD_RESEARCH, PROVIDER_ADAPTERS and HISTORY_SAMPLE are in [archive/process-2026-11](archive/process-2026-11/) (history, not instructions). Everything left in `docs/` is a current feature doc with no dead links. **Old Python engine removed (2026-11-10):** `engine/`, the `.py` scripts and tests, and the two test cases that ran them. The desk is Node only. One Python file stays on purpose: `tests/fixtures/talib-reference.py`, which made the reference numbers the study tests compare against.
- **Code map, checked by tracing from the launcher (2026-11-10).** The desk is `desk.html`, `src/desk/`, `src/core/`, `server/desk/`, `scripts/desk/` and the Rithmic connector in `scripts/rithmic_bridge/`. The files directly in `src/` (including `src/main.ts`, `src/workspace.ts` and `src/desk.ts`) and the pages `index.html`, `workspace*.html` and `proof*.html` are the **older pre-desk app**: never put desk features there. `server/hub.mjs` hosts both.
- **Left in place on purpose (Kevin, 2026-11-10):** the pre-desk app (26 test files and the shared server depend on it; remove it only if it gets in the way), the early Rithmic test folders (`scripts/rithmic_baseline`, `scripts/rithmic_plugin_probe`), the benchmark scripts and a few unused small files. No code anywhere places orders.
- **Old wording in feature docs is history, not rules.** Several docs in `docs/` still say "acceptance", name checklist rows (F08.06 and the like) or point at STATUS/DECISIONS. Read them for how a feature works; the only rules are in [CLAUDE.md](CLAUDE.md).

## Decisions (Kevin, 2026-11-09)

- Prove the desk **alongside** building: use it in real sessions and fix stability, restart-recovery or live-data problems as they show up. No separate "prove first" phase.
- Auto-start stays **off**. Kevin starts the desk himself.
- Claude reading Schwab data, and cleaning up merged branches: see [CLAUDE.md](CLAUDE.md).
- (2026-11-10) Every build is a standalone widget, and the build order is the list below. There is no "stock desk" or "futures desk" to build: the first layout is named Default, and Kevin creates and names others from the widgets. Momo and premarket gappers are two scans on one scanner engine. See [VISION.md](VISION.md).

## Next (one widget per step, each starting with a planning talk; the end goal is in [VISION.md](VISION.md))

1. **Breadth board. On hold (Kevin, 2026-11-10):** he has ideas to discuss first; do not start it until he brings them. The full list in VISION.md (incl. DIA). Nasdaq A/D and Nasdaq TICK are available, with today's 1-minute history only (see the market-hours check above). To settle in its planning talk: whether to test live streaming of `$` names.
2. **Scanner**, from scratch, in phases (worst case Kevin stays with thinkorswim's scanner):
   - Before its planning talk, free live tests: how many stocks Schwab returns per quote request and how often, and whether the reply carries average volume, float and premarket volume.
   - A: the engine (a light sweep of a list of stocks, not full market opens) plus one simple scan (for example, biggest % movers on the watchlist) to prove it live.
   - B: the real filters and columns, then the momo scan from Kevin's rules.
   - C: the premarket gapper scan, after a data test on a real premarket morning.
   - Alongside C: premarket high/low lines on the chart. A quick code search (2026-11-10) found no such study, so it looks unbuilt; confirm, then plan it as a small chart study.
3. **News, filings, halts and calendars.** Free sources first.
4. **AI wingman.** Read-only connection. Could come earlier in a simple form if Kevin wants.

## Open questions (decide when that module comes up)

- Float data: is Schwab's `marketCapFloat` usable, or is a paid source needed (FMP Starter about $19–29/mo)?
- Real-time headlines: Alpaca news may be free (unverified), or Benzinga via Massive about $99/mo.
- Whole-market scan: is Schwab's 60 listed names plus top-10 movers enough, or is a full-market feed needed (Alpaca about $99/mo, Massive about $199/mo)?
- Gamma levels: SPY → ES as well as QQQ → NQ?
- Journal: how thinkorswim trades get in (CSV export or Schwab account data, which needs Kevin's OK).
