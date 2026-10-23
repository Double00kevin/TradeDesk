# Acceptance batch `acceptance/flow2` — remaining flow / DOM acceptance steps (plan B3)

October 23, 2026 · Claude Code cloud session · built on main feedc75 · **container / synthetic fixture only: nothing here is acceptance.**

## Outcome

`node scripts/acceptance/run.mjs --suite flow …` now also runs **23 new checks** (47 flow checks in all) at the end of the flow suite, on the same replay, target and panels. Each performs a remaining manual step of plan batch B3 ([plan §4](2026-10-22-remaining-rows-plan.md)) through the desk's own UI — the pointer over a bubble at its computed position, a header-edge drag, replay play / pause with a header-menu reset, pop-out windows, clicks on signal rows, the DOM catalog / columns / VWAP dialogs, heatmap settings — and compares what the desk shows (inspection data, tooltip and panel text, **canvas pixels at coordinates computed from the drawn view**) with values re-derived from the recording files. Every step of the B3 rows is now automated except an optional palette look on F12.02. Pass rules the docs left open are written first in [DEFINITIONS #acceptance-flow2](../DEFINITIONS.md#acceptance-flow2) (P1–P9, TradeDesk's own).

| Piece | What |
|---|---|
| `scripts/acceptance/checks/flow2.mjs` (new) | `FLOW2_CHECKS` (merged into `FLOW_CHECKS`, so into the matrix) and `run2(ctx, S)`, called at the end of `flow.mjs run()` with that suite's panels, books and signal inputs. `FLOW2_INVENTORY`: PROJECT "Exact DOM catalog names" rows → check ids, for batch B2's inventory rows. `--perturb-flow` covers the new checks. |
| `scripts/acceptance/checks/flow.mjs` | Imports / merges flow2; in the seek block two more checks (FL-TAPE-SPEED-EARLIER at the seek-back clock, FL-SIG-CUMTEXT from the MBO panel's text); keeps the second heatmap's id; calls `run2`. |
| `scripts/acceptance/lib/flow-expect.mjs` | Independent expected side (imports nothing from `src/` / `server/`): aggressor ids zipped onto tape rows (browser's newest-50,000 rule), aggressive orders, Big Trades rows, Delta Bar, CVD with size filters (print / order), Book Speed with coverage, Spread with EMA / SMA, E19 ledger on buckets, POC Dynamic with its minute path, Session Imbalance, Zig Zag swings and Volume Swing marks, DOM VWAP for all eight periods with sd / percent envelopes, Signals-column marks, burst state; `rawBubbles` also returns the reference count per minute. |
| `src/desk/chart/chart.ts`, `src/desk/render-info.ts` | **Read-only inspection only:** the chart's `rendered()` record also carries `layout` (plot, TD Regime band, lower panes with their study, CSS px) so pixel probes can be placed. No drawing or behaviour change; no replay-engine file touched (`REPLAY_ENGINE_VERSION` unchanged). |
| `scripts/acceptance/matrix.mjs` + `docs/ACCEPTANCE.md` | Rows F08.04, F10.03, F10.05, F11.03, F11.04, F12.01–F12.05, F13.01, F13.02, F13.06, E01, E14, E17, E19 updated (checks, manual step now "None" or optional); regenerated (132 rows). |
| `docs/DEFINITIONS.md` | New section [#acceptance-flow2](../DEFINITIONS.md#acceptance-flow2) (appended at the end). |
| `tests/acceptance-flow2.test.mjs` (new, 8 tests) | Hand-worked examples, mostly the DEFINITIONS validation examples (R1, R7, R8, R9, R3, Session Imbalance, E19, E04), VWAP periods, and the matrix wiring. |

## Rows automated (row → check ids; new in **bold**)

| Row | Checks | The step as the harness performs it |
|---|---|---|
| F10.03 | FL-BUBBLES-AUTO, **FL-BUBBLE-HOVER** | Pointer to the newest prints at or above their minute's automatic threshold, at x = the drawn time position and y = the price row; the tooltip's "auto 99.5th pct of N groups, trailing 30 min = X" equals the re-derived N and X. |
| F10.05 | FL-TAPE-SPEED, FL-TAPE-SCROLL, **FL-TAPE-BURST**, **FL-TAPE-SPEED-EARLIER** | Header at the target in contracts and prints: BURST exactly when value > 0 and ≥ p95; after the 10-min seek back: value, p95, BURST re-derived at that clock. |
| F11.03 | FL-DOM-COLUMNS, **FL-DOM-RESIZE** (+ catalog columns, below) | Bid header right edge dragged 30 px with the pointer; saved width = before + drag ÷ scale (±1 px); same after a page reload. |
| F11.04 | FL-DOM-PROFILES, **FL-DOM-PROFILE-PLAY** | Replay played at 10×, "Reset this profile" from the header menu, pause; reset profile = prints at/after the reset time to the paused clock (recording re-read to that clock); session profile = session volume. **Fails — desk defect 1.** |
| F12.01 | FL-HEAT-BAND, **FL-HEAT-PIXELS** | Pixels at held levels in the last 30 s: ≥ 50 drawn, < 50 hidden (P6). The heatmap has no hover, so the old step's hover part does not exist. |
| F12.02 | FL-HEAT-SETTINGS, **FL-HEAT-PIXELS** | Filter 50 hide judged on pixels; the palette's colours remain an optional look. |
| F12.03 | FL-LIQFLOW, **FL-LIQFLOW-DRAW** | Last 10 bars: up / down colour at each bar's x by the sign of net; nothing at a gap; net = added − removed, executed ≤ removed. |
| F12.04 | FL-HEAT-SPREAD, **FL-REGIME-STRIP**, **FL-DOM-BOOKSPEED**, **FL-DOM-SPREADSTRIP** | Regime band starts at the plot's bottom edge, every classified minute cell drawn, label in the readout, spread / book-speed panes drawn; DOM strips below. |
| F12.05 | RP-CLOCK, FL-HEAT-CLOCK, **FL-HEAT-POPOUT** | Both heatmaps popped out: each window draws its store at the target, newest column on the grid, heat pixels drawn; returned afterwards. |
| F13.01, E14 | FL-SIG-ICEBERG, **FL-SIG-EVIDENCE** | Click the iceberg row: "Model td-iceberg v3", order id, re-derived fills and peak, over-fill line. |
| F13.02, E19 | FL-SIG-SEEK, **FL-SIG-CUMTEXT**, **FL-DOM-ICESTOP** | The panel's cumulative line text after the seek back and at the target; the DOM E19 strip's buckets. |
| F13.06 | FL-SIG-SEEK, FL-SIG-ICEBERG, **FL-SIG-EVIDENCE** | Click one row of each kind listed (iceberg, sweep, stop run, absorption): model id / version, evidence lines, invalidation exactly when broken, "Known at". |
| E01 | CH-CVD, FL-DEEPDELTA, **FL-DEEPDELTA-CHART** | Chart Deep Delta study from the Studies dialog, four ranges, 1-min bars: newest bar [delta, shadow high, low, no side] per range. |
| E17 | FL-SIG-ABSORPTION, **FL-DOM-SIGCOL** | DOM Sig column (lookback 600 s): A / S / W marks at re-derived absorption and sweep prices, I at the hub's icebergs, every visible row. |
| F08.04 | DOM-VWAP, STUDY-VWAP, **FL-DOM-VWAP-PERIODS** | DOM VWAP column: session, RTH, week, month, anchored (60 min back), rolling 300 s / 15 min / 500 orders, ±1/±2 σ and 0.1/0.25 %. |
| DOM catalog (inventory rows; on F11.03 / F12.04 / E17 / E19 / F08.04 until B2 adds them — `FLOW2_INVENTORY`) | **FL-DOM-BIGTRADES**, **FL-DOM-SIGCOL**, **FL-DOM-BOOKSPEED**, **FL-DOM-ICESTOP** + FL-SIG-CUMTEXT, **FL-DOM-CVD**, **FL-DOM-DELTABAR**, **FL-DOM-POC**, **FL-DOM-SESSIMB**, **FL-DOM-SPREADSTRIP**, **FL-DOM-VSWING**, DOM-VWAP + **FL-DOM-VWAP-PERIODS** | A second DOM: Columns dialog (Big, Sig, POC, S.Imb, V.Swing, VWAP), Catalog dialog (Big Trades p99 of orders over the last 10 min; strips Delta Bar 30 s, CVD 30 s prints ≥ p80 then orders ≥ 2 × that, Book Speed 60 s / 4, Spread 60 s EMA 4, E19 60 s; POC 70 %; Volume Swing 60 s / 20 ticks): every visible cell and the inspection values. |

## Rows left manual, and why

| Row | Why |
|---|---|
| F12.02 (palette) | Whether viridis "looks like" viridis is a look; legend, filter and resolution are automated. Optional. |
| Live parts of F10.01, F11.01, F11.02, F11.05, F11.06 | Not in B3; need live RTH (unchanged). |
| F13.03 / F13.04 / F13.05 (TD Wall) / E10 / E15 / E16 | TD Reload / Liquidity Scan / Wall are plan batch B2. |

## Container results (harness checks, not acceptance)

Hub from this branch on a temp runtime (`TRADEDESK_DESK_RUNTIME`, `TRADEDESK_DESK_AUTOCONNECT=0`, `TRADEDESK_PORT=8790`), headless Chromium from `/opt/pw-browsers`; synthetic fixture (`make-fixture.mjs`, 12 instruments, 2026-10-12 08:20–09:30 CT) + `flow-fixture.mjs` sweeps; target 09:25:00 CT, primary ESZ6 (104,375 prints; MBO ready).

- `run.mjs --suite flow`: **94 PASS, 1 FAIL** (twice; the second on a fresh copy of the fixture and a fresh hub) — the 48 core checks incl. HARNESS-RESTORE PASS; flow 46 PASS, 1 FAIL = FL-DOM-PROFILE-PLAY (desk defect 1). Run ≈ 4.8 min (was 69 s).
- `run.mjs --suite flow --perturb-flow all`: **all 47 flow checks FAIL** as they must (24 earlier + 23 new), core 48 PASS, restore PASS, no check errored.
- Fixture limits: FL-HEAT-PIXELS had no constant level below 50 in the simulator's books (only "drawn" probes judged; the desk's recording has both); Session Imbalance had no stacked run; spread constant 1 tick.
- Gates: `npm run typecheck` 0, `npm run build` 0, full `npm test` **1,267 tests, 1,255 pass, 12 fail** — exactly the guarded-environment set (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); new `tests/acceptance-flow2.test.mjs` 8/8.

## Desk defects found (not fixed here)

1. **F11.04 — a profile reset while the replay plays starts at a stale clock.** Step: FL-DOM-PROFILE-PLAY (replay at 10×, header menu "Reset this profile (data clock)"). Expected (DOM.md data clock; F11.04 "counts only later prints"): reset time ≥ the replay position the ladder already shows. Measured three times: reset 14:25:13.46 while the store was at 14:25:18.57 (also 15.71 vs 18.72 and 18.54 vs 18.94; each reset equals the status clock) — the DOM's `nowUs()` prefers the hub's replay status (`ctx.replayOf(...).clockUs`, sent once a second) over the store's `replayAt.clockUs`, so a reset during play lands up to 1 s × speed early and counts prints already on the ladder. Same clock feeds the DOM's traded Reset, CVD reset and windows while playing. Suggested fix (desk): use the store's `replayAt.clockUs` when it is newer.
2. **Finding, not a defect:** the heatmap has no hover for resting size (the old F12.01 manual step assumed one); PROJECT F12.01 does not require it.

## Desk commands (PowerShell, `C:\Users\doubl\Projects\TradeDesk`, desk running, after merge + build)

```powershell
node scripts\acceptance\run.mjs --suite flow --channel chrome --headless
node scripts\acceptance\run.mjs --suite charts,flow --channel chrome --headless   # as on October 22, with the new checks
```

Report: `runtime\acceptance\<date>\run-<time>\report.md` (flow checks carry `suite: flow`). The run plays the replay for ~3 s at 10× (FL-DOM-PROFILE-PLAY) and seeks it back to the target; it pops out two windows briefly and reloads the page twice. Expect FL-DOM-PROFILE-PLAY to FAIL until defect 1 is fixed. On the 12-instrument desk replay the suite will take several minutes longer than before (catalog DOM, nine VWAP periods, pixel scans).
