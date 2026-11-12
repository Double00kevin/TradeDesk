# TradeDesk notes — current state

Rewrite this page in place. Keep it under 700 words. Claude trims it at the end of every working session.

## Where things stand (2026-11-11)

- **Process reset (Kevin, 2026-11-09).** All the code was kept. The old process docs are in [archive/process-2026-11](archive/process-2026-11/): history, not instructions. The old 221-row checklist is [PROJECT.md](archive/process-2026-11/PROJECT.md), reference only.
- **The desk runs live.** Rithmic (ES/NQ) and Schwab both connect. Not yet proven for daily use: a full session without trouble, live-data correctness, recovery after a restart, and the Schwab book merge.
- **Kevin's chores** (Claude reminds him, never does them): Schwab login every 7 days (`TradeDesk.cmd schwab-login`); R|Trader Pro running and logged in with Allow Plug-ins. Auto-start is off; Kevin starts the desk himself.
- **Built:** charts, 14 drawing tools, studies, footprint, DOM, heatmap, MBO, tape, TPO, GEX levels, watchlist, correlation, replay and recording, alerts, backtest, journal. Docs: [docs/](docs/).
- **Cleaned out on 2026-11-10:** the old scanner panel, the old acceptance robot, the old Python engine and Schwab Python tools, stale docs, and the old acceptance pass rules in DEFINITIONS. The desk is Node only. Kept unused for a future scanner: the Schwab movers connection (`schwab-movers`, `schwab-screener` in `server/desk/service.mjs`). The read-only `?acceptance=1` page hook stays (Claude's way to look at the desk).
- **Code map.** The desk is `desk.html`, `src/desk/`, `src/core/`, `server/desk/`, `scripts/desk/` and the Rithmic connector in `scripts/rithmic_bridge/`. The files directly in `src/` (including `src/main.ts`, `src/workspace.ts`, `src/desk.ts`) and the pages `index.html`, `workspace*.html`, `proof*.html` are the **older pre-desk app**: never put desk features there. `server/hub.mjs` hosts both.
- **Left in place on purpose (Kevin):** the pre-desk app (26 test files and the shared server depend on it), the early Rithmic test folders, the benchmark scripts. No code anywhere places orders.
- **Old wording in feature docs is history, not rules** ("acceptance", checklist rows like F08.06). The only rules are in [CLAUDE.md](CLAUDE.md).
- **Rule checks (2026-11-10).** `scripts/ci/check-rules.mjs` runs in the full check and for docs-only changes: no order code, server local only, secrets out of git, word caps, no new pages. It also runs by itself before every commit and push, and warns loudly when its own lists change. Lists: `scripts/ci/rules.json`; changing one needs Kevin’s OK. A new feature doc or top-level file must be added there.

## Schwab data (live-tested; full findings at the end of [the Schwab reference](docs/SCHWAB_TRADER_API_REFERENCE.md#live-test-findings))

- Quotes and 1-minute history work for $TICK, $TRIN, $ADVN, $DECN, $VIX, $VXN, $TNX, /ES and /NQ.
- Nasdaq breadth uses Schwab.com names, not thinkorswim names: $TICQE, $ADVQE, $DECQE, $TRIQE, $UVOQE, $DVOQE, $VOLQE. Their history is today only.
- Ask for history with start and end dates, never a "period".
- $ADD returns 0 (use ADVN − DECN); $TNX is the yield × 10.
- Not tested: live streaming of `$` names (needs a code change).
- Check live numbers through the running desk (`schwab-look`).

## Decisions (Kevin)

- Prove the desk alongside building; no separate "prove first" phase.
- Every build is a standalone widget. The first layout is Default; Kevin names others. Momo and premarket gappers are two scans on one engine. See [VISION.md](VISION.md).
- Working habits (2026-11-10): one job per thread. For every change Claude says what changed, why, what it affects, and what was and was not checked.
- No project restart: the code stays; the process was what needed replacing.
- Chart gamma levels (2026-11-11): NQ from QQQ, ES from SPY, always; NDX/SPX route off.

## Next (each starts with a planning talk)

1. **Watch panels, breadth first** (Regime, Anchors, Internals, Fear). Built 2026-11-11; defaults in VISION.md. In real-session trial; futures board next.
2. **Scanner (optional; worst case Kevin keeps thinkorswim's).** From scratch, in phases. First, free live tests: stocks per Schwab request, how often, and whether it carries average volume, float and premarket volume. Then A: engine plus one simple scan. B: filters and the momo scan. C: premarket gappers, plus premarket high/low chart lines (look unbuilt).
3. **News, filings, halts and calendars.** Free sources first.
4. **AI wingman.** Read-only.
- Later: Kevin's small desk tweaks.

## Open questions (decide when that module comes up)

- Float: is Schwab's `marketCapFloat` usable, or is a paid source needed (about $19–29/mo)?
- Real-time headlines: free option unverified; paid about $99/mo.
- Whole-market scan: is Schwab enough, or is a paid feed needed (about $99–199/mo)?
- Journal: how thinkorswim trades get in (CSV export, or Schwab account data with Kevin's OK).
