# feat/dom-reference-final — band ticks, DOM capability reasons, DOM Important Levels, calendar v3

October 23, 2026 · Claude Code cloud session · built on main feedc75 · plan batch 3 ([remaining-rows plan §3 row 3](2026-10-22-remaining-rows-plan.md)) · **offline / container only: nothing here is acceptance.**

Rows: F17.02, F01, F17.03, DOM Important Levels (inventory), F18.01. No replay-engine source changed (`REPLAY_ENGINE_VERSION` stays; `desk-replay-engine-lock` passes). No own-study calculation changed (`OWN_STUDIES_VERSION` / `REGISTER_STUDIES_VERSION` unchanged). PROJECT row states not touched.

## Definitions written first ([DEFINITIONS #dom-reference-final](../DEFINITIONS.md#dom-reference-final), TradeDesk's own)

- **R1 band ticks** (F17.02 / F01): on a variable-tick instrument every size in ticks is band ticks; bar rules run on band-tick ordinals, prices stay exact grid indices; axis label steps are multiples of the lcm of the band steps; crosshair snaps to the nearest tradable band price; spread pane counts band ticks from each heat column's best bid; TD Regime near depth ±near band ticks. Fixed tick: identity, nothing changes.
- **R2 DOM disabled-feature reasons** (F17.03): column / strip / filter → capability-matrix feature map; disabled ones written over the ladder with the matrix reason and ⊘ on their headers; limited ones in inspection data only.
- **R3 DOM Important Levels**: `lib:tdimportant` by the chart's own `computeStudy` call on the DOM's 1-minute bars with the chart's session rule; newest-bar outputs marked at their rows; "prior session not loaded" stated.
- **R4 calendar v3** (F18.01): EUREX group; CME rows verified only where a primary CME document states them.

## What was built, per row

| Row | Files | What |
|---|---|---|
| F17.02, F01 — bar sizes | `src/core/band-grid.mjs` (new), `src/desk/bars.ts`, `src/core/synthbars.mjs`, `src/core/countbars.mjs`, `server/desk/alerts.mjs`, `src/desk/panels/backtest-panel.ts`, `mbo-panel.ts`, `src/desk/chart/series.ts` | Range, Renko, vol and P&F sizes in band ticks in the chart, server alert bars, backtest and MBO swing bars (one rule; server = chart tested on a random tape across a band boundary); countdown / progress texts in band ticks. Builders take `bands` (gridBands); `null` = before. The chart rebuilds when the instrument's bands arrive (INC). |
| F17.02, F01 — price axis | `src/desk/chart/chart.ts` | Label step a multiple of the lcm of the band steps; crosshair price (axis tag, readout) snapped to the nearest tradable band price; P&F boxes drawn on band-tick boxes. |
| F17.02, F01 — spread pane | `src/desk/chart/band-spread.ts` (new), `chart.ts` heatMean | Heat columns decoded once per column array (HeatCursor) on variable-tick instruments: spread = band ticks from the column's best bid to bid + s; unknown when no bid level / before the first keyframe; trimmed arrays restart at a keyframe. Fixed tick: the column's `s` as before. |
| F17.02 — chart Regime | `src/desk/chart/heat-derived.ts`, `src/core/flow-inputs.mjs`, `server/desk/alerts.mjs` | The chart's (and DOM line's) RegimeTracker and the alert engine's RegimeReplay get the instrument's bands (near depth ±near band ticks). Pattern Builder's local RegimeReplay fallback (`pattern.mjs:516`, batch 1's file) left as is: it is used only when no `ctx.regimeReplay` is given. |
| F17.03 | `src/desk/dom.ts` (`domFeaturesInUse`, `domFeatureStates`), `src/desk/panels/dom-panel.ts`, `src/core/capabilities.mjs` (FEATURES `spread`) | DOM computes the market's capability matrix (as the chart: `sourceOf`, `observedFor`, `capabilityMatrix`), lists features in use with their state; disabled ones written "Disabled — <reason>" over the ladder, ⊘ on the headers that need them; all in `canvas.dataset.dom.features` / `dataset.features`. |
| DOM Important Levels | `src/core/domstudies.mjs` (`domImportantLevels`, `IMPORTANT_MARKS`), `dom-panel.ts` | Column "Lvls" (Columns dialog); catalog dialog: H / L, ONH / ONL, until-touched, typed levels; footer "levels: prior session not loaded"; values in `dataset.dom.important`. |
| F18.01 | `data/calendar/exchange-calendar.v1.json` (version 3, published 2026-10-23) | EUREX group (Europe/Berlin, 01:10–22:00, close 22:00, no pre-open assumed) with the 2026 closed days 1 Jan, 3 Apr, 6 Apr, 1 May, 24 Dec, 25 Dec, 31 Dec (verified, Eurex *Trading Calendar 2026* PDF, and holiday-regulations page: US holidays do not close these products); `exchangeDefaults.EUREX = eurex`. Columbus Day / Veterans Day (rates) now verified normal (CME 2026 settlement notices "all products will settle at their normal times" + not in CME's 2026 Globex holiday list). The other 41 unconfirmed CME rows stay **unconfirmed**: CME publishes holiday halt / early-close times only in the interactive table on cmegroup.com/trading-hours.html, which could not be read from here (403 / script-rendered); its settlement PDFs give settlement times only. Each such row's note now says so (re-checked 2026-10-23). New sources listed in the table. |
| acceptance | `scripts/acceptance/checks/flow.mjs` (FL-DOM-FEATURES), `matrix.mjs` (F17.03 row), `docs/ACCEPTANCE.md` (regenerated) | FL-DOM-FEATURES: Sig column + Spread strip turned on through the DOM's dialogs on a replay; expected from docs/REFERENCE (replay → every capability "recorded" → each feature limited "as recorded", none disabled, no ⊘ / "Disabled —"). |

## Tests

- New `tests/desk-dom-reference-final.test.mjs` (11 tests), expected values worked by hand from the definition's price lists and the published hours: ordinals; Renko 4 (5.50 / 4.70, server = chart; grid-unit bricks differ = the old behaviour fails it), Range 4 (bars of 3 + 1 trades), P&F box 2 (4.90–4.95 / 5.00–5.25), vol bars, progress texts; random-tape server = chart for renko / vol / pnf / range with bands, every bar price a tradable band price, fixed-tick results equal with and without the new argument; axis lcm, crosshair snaps, band spread and the column cache (incl. a trimmed array); RegimeReplay passes bands, nearDepth 13 vs 3; DOM feature map and reasons for a Schwab equity, simulator (limited only) and no matrix; DOM Important Levels = the definition example and = the chart study's last-bar outputs, typed level, prior not loaded; EUREX closed days, CEST / CET closes (2026-10-23 20:00Z, 2026-10-26 21:00Z), trade date and session start across Christmas, US Thanksgiving open; CME unconfirmed rows annotated, Columbus / Veterans verified.
- Updated for the table version: `tests/desk-sessions-step10b.test.mjs` (version 3; "no calendar" note now on IDEM since EUREX has one), `tests/desk-server-residuals.test.mjs` (calendar identity v3).
- `npm run -s typecheck` 0 · `npm run -s build` 0 · full `npm test`: **1270 tests, 1257 pass, 13 fail** — the 12 known guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3) plus `desk-round2` "coarse heat history is causal", which calls `Chart.prototype.heatMean` on a bare object (`this.bandsNow` missing). Fixed (heatMean reads `gridBands(store.inst)` directly); `desk-round2` 11/11 and this batch's tests then pass, typecheck and build re-run clean.

## Container results (harness checks, not acceptance)

Fixture: `make-fixture.mjs --minutes 40 --instruments 3` (ESZ6, NQZ6, YMZ6; 294,375 lines), hub on a temp runtime, port 8790, `TRADEDESK_DESK_AUTOCONNECT=0`, headless Chromium 1243 from /opt/pw-browsers.

- `run.mjs --suite flow --at "2026-10-12 08:55:00"`: **44 PASS, 2 SKIP** (FL-SIG-SWEEPS / FL-SIG-ABSORPTION: none at the target in the fixture), FL-DOM-FEATURES PASS (7 features limited "as recorded").
- `--perturb-flow FL-DOM-FEATURES`: FL-DOM-FEATURES **FAIL** as it must; the rest unchanged (43 PASS, 2 SKIP).
- Scratch browser check (not committed): DOM with the Lvls column (H / L on) on the fixture replay at 08:55 → OPEN 25945, H 25977, L 25942 = first print / session high / low re-derived from the recording files (harness reader); footer "levels: prior session not loaded" (the fixture holds one session). No page errors.
- No variable-tick instrument exists in the fixture (or on the desk's usual list): the band-tick code is exercised by the unit tests only.

## Open items

- **DOM Important Levels has no matrix row:** matrix rows must be PROJECT F/E/additional rows (acceptance-harness test), and the 104 inventory rows are batch B2's. B2 can add "FL-DOM-LEVELS" as the scratch check above (expected OPEN / H / L from the session's prints, PDH / PDL / PDC from the previous session's prints when the replay holds it).
- **CME holiday halt / early-close times stay unconfirmed** (41 rows). To confirm: open cmegroup.com/trading-hours.html → holiday calendar in a browser on the desk PC and read each date's Globex hours; then set `verified: true`, the time and a source per row (table edit only; bump the table version).
- Eurex pre-trading start not in the 2026 calendar PDF: `preOpenMinutes` 0 (no pre-open state assumed).
- Calendar v3 changes the table identity: **persisted keyframes and durable checkpoints built under v2 are rebuilt by replay on first use** (by design). The first seeks / reopen after installing are cold — do not read them as a budget regression; re-measure after one warm-up seek.
- `pattern.mjs` local RegimeReplay fallback without bands (batch 1's file).
- Variable-tick live check: needs an instrument whose INC rows give more than one increment (e.g. a CME futures option) — PLL step for the PM.

## Desk commands for the PM (Kevin's PC, after merge)

```
TradeDesk.cmd stop
git pull && npm ci && npm run build
TradeDesk.cmd
:: F17.03 + DOM flow suite on the 2026-10-12 replay (FL-DOM-FEATURES is new)
node scripts/acceptance/run.mjs --channel chrome --headless --suite flow
:: F18.01 / F01 / F17.02 unchanged checks
node scripts/acceptance/run.mjs --channel chrome --headless --suite platform
```

Manual (≤ 3 items): (1) a DOM on ESZ6 replay: Columns → Show Lvls, catalog → H / L on: OPEN / H / L rows; on a 2-session replay PDH / PDL / PDC. (2) A DOM on a Schwab stock with the Sig column: "Disabled — Iceberg signal needs market by order …" line and ⊘ on Sig. (3) Instrument details of FDAX (if subscribed) or `cal.daySchedule('EUREX','FDAX','2026-12-24')`: closed.
