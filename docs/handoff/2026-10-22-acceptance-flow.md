# Acceptance batch `acceptance/flow` — DOM, tape, heatmap, MBO and order-flow rows

October 22, 2026 · Claude Code cloud session · built on main 4adab64 · **container / synthetic fixture only: nothing here is acceptance.**

## Outcome

`node scripts/acceptance/run.mjs --suite flow …` now runs, after the unchanged core checks and on the same replay and target, 24 new checks (`FL-*`) that perform the manual steps of the F10–F13 and E rows through the desk's own UI and compare what the desk draws or holds with values re-derived from the recording files. 24 matrix rows now carry flow checks; the rest of the rows in scope stay manual with a sharpened one-line step and the reason.

| Piece | What |
|---|---|
| `scripts/acceptance/checks/flow.mjs` (new) | The suite: `FLOW_CHECKS` (descriptions, merged into the matrix's `CHECKS`) and `run(ctx)`. Builds its own panels in the harness layout (Time & Sales, a 1-min chart, a DOM, two heatmap charts, an MBO panel), drives them with real input — settings dialogs (`.modal` forms), chart / DOM menus and submenus, a DOM column header's context menu, panel keys (↓, End, B, C), the mouse wheel, a click on a tape row, a page reload — and reads the panel inspection data and the `?acceptance=1` hook. `--perturb-flow <id,…\|all>` (refused with `--label desk`) changes the expected side of those checks so each must FAIL. `node scripts/acceptance/checks/flow.mjs --print-expected` prints the expected values the manual steps are judged against (no browser). |
| `scripts/acceptance/lib/flow-expect.mjs` (new) | The independent expected side (imports nothing from `src/` or `server/`): streamed record reader (a full day of MBO lines is never held), MBP + MBO books from `QI`/`Q`/`GAP`/`D`/`DE`/`BB` with 250 ms heat samples and book-update counts, raw T&S rows, instant speed and its p95, raw-print bubbles (manual / delta / split / automatic threshold), sweeps / stop runs / absorption from the live prints, native iceberg evidence, liquidity added / removed between heat samples, Deep Delta ranges. |
| `scripts/acceptance/checks/flow-fixture.mjs` (new) | Container self-test input only: inserts three synthetic sweeps (one a stop run, one by time + side) into a **synthetic** fixture, because the simulator's books are deep enough that its recordings hold no aggressive order over three prices. Never for a real recording. |
| `scripts/acceptance/run.mjs` | `--suite flow[,…]` (one import, a `SUITES` table, the suite call after WS-POPOUT, the suites list in the report). Default run unchanged. `matrixStatus(checks, suites)` counts a suite's checks only when that suite ran. |
| `scripts/acceptance/matrix.mjs` + `docs/ACCEPTANCE.md` | `...FLOW_CHECKS` in `CHECKS` (shown as `run.mjs --suite flow`); rows F10.01–F13.06 and E01, E04, E05, E14, E17–E20 updated; regenerated (132 rows). |
| `src/desk/acceptance-hook.ts` (read-only additions) | `heat(id, 'fine'\|'coarse', back)` — a heat column decoded from its keyframe / delta encoding; `heatTimes(id, series)`; `signals(id)` — the store's signals with `hist`; `book(id)` — the store's MBP / MBO levels and BBO (diagnosis). |
| `src/desk/panels/tape-panel.ts`, `src/desk/render-info.ts` | Read-only inspection: the tape's `rendered()` record also lists the rows drawn (`shown`: source time, placement time, tick, size, side, prints, first index). No drawing or behaviour change. |
| `tests/acceptance-flow.test.mjs` (new, 6 tests) | Hand-worked examples of every flow-expect re-derivation and the matrix wiring. |

## Rows automated (row → check ids)

| Row | Checks (new in **bold**) | What the step does in the UI |
|---|---|---|
| F10.01 | RP-TAPE, TAPE-NEWEST, **FL-TAPE-RAW**, **FL-TAPE-DETAIL**, BUD-DATALAT | T&S settings dialog: raw prints, minimum size (80th pct of the last 5,000 sizes, ≥ 2); every row drawn = newest recorded prints ≥ that size (source time, tick, size, side). Click the newest row: detail names its aggressor / passive order ids as recorded. |
| F10.02 | **FL-BUBBLES-MANUAL** | Chart menu → Big trades → settings: one bubble per print, manual minimum (99th pct, ≥ 10), modes volume, delta and split: bubbles drawn = independent count from the first visible minute. |
| F10.03 | **FL-BUBBLES-AUTO** | Same with the automatic threshold (99.5th nearest rank of the trailing 30 min, same session, floor 10, ≥ 100 prints). |
| F10.05 | **FL-TAPE-SPEED**, **FL-TAPE-SCROLL** | Header speed and p95 in prints, then contracts (dialog); ↓ twice pauses and scrolls back 6 filtered rows; End catches up. |
| F11.01 | DOM-BBO, **FL-DOM-SPREAD**, BUD-DATALAT | DOM spread ticks / state and the BBO it is taken from. |
| F11.02 | **FL-DOM-MBP**, **FL-DOM-MBO**, **FL-DOM-MINORDER** | B → MBP only, B → MBO only, book dialog minimum order 5: every visible bid / ask cell vs the books rebuilt from the lines. |
| F11.03 | **FL-DOM-COLUMNS** | Header menu Move left, Columns dialog (Δ hidden, Bid width 90), save + page reload: same columns and widths. |
| F11.04 | **FL-DOM-PROFILES** | Profiles dialog (volume session; volume since reset), header menu "Reset this profile": the reset one is empty, the session one = session volume per price. |
| F11.05 | RP-SESSION, **FL-DOM-CONTEXT** | Context line: open (provider OP of the session, else first trade), prior close rule, volume / trades text, price-limits statement. |
| F11.06 | **FL-DOM-RECENTER** | Wheel 5 notches: follow off; C: follow on, last price inside the middle half. |
| F12.01 | **FL-HEAT-BAND** | Heatmap chart: the newest fine column is on the last 250 ms grid time ≤ target and holds, within ±10 ticks of the best prices, the rebuilt book (MBP inside its range, MBO beyond). |
| F12.02 | **FL-HEAT-SETTINGS** | Heatmap settings dialog (viridis, ≥ 50 hidden, depth 20, 2 ticks per row): legend states each. |
| F12.03 | **FL-LIQFLOW** | Heatmap menu → Liquidity added − removed pane: last 20 bars' added / removed / removed by executions / gap vs independent steps between the desk's 2 s samples. |
| F12.04 | **FL-HEAT-SPREAD** | Lower panes Bid/ask spread + Book speed: newest column spread = rebuilt best ask − best bid; panes and regime strip drawn. |
| F12.05 | RP-CLOCK, **FL-HEAT-CLOCK** | Heatmaps of two instruments: both stores at the target, newest heat column on the same grid time. |
| F13.01, E14 | **FL-SIG-ICEBERG** | Every native over-filled iceberg: size = fills naming the order as passive, shown peak = its largest displayed size in the D lines; MBO panel lists each with model id / version. |
| F13.02, E19 | **FL-SIG-SEEK** | Replay sought back 10 min and forward (the Replay panel's protocol request): no later signal; the held set = those known by then; MBO panel cumulative iceberg / stop = Σ side × size known by then; restored at the target. |
| F13.05, E17 | **FL-SIG-ABSORPTION** | Absorption signals = flows re-derived from the prints (time, price, absorbing side, size, prints, threshold, broken). TD Wall stays manual. |
| F13.06 | **FL-SIG-SEEK**, **FL-SIG-ICEBERG** | No future signal after a seek back; model id / version per listed signal. |
| E01 | CH-CVD, **FL-DEEPDELTA** | DOM "VWAP and Deep Delta" dialog: strip, 60 s, ranges [1,5), [5,20), [20,∞), all: newest bar delta, shadow high / low, no-side volume per range. |
| E18 | **FL-SIG-SWEEPS** | Sweeps / stop runs (time, side, from, to, levels, size, prints, stop run) = re-derived from the live prints. |

## Rows left manual, and why

| Row | Why it stays manual (step sharpened in the matrix) |
|---|---|
| F10.01, F11.01, F11.02, F11.06 (live parts) | Need a live RTH session: live arrival within 1 s, "book ready + MBO", dim-until-read rows, "stale" / "rebuilding" states. Their replay parts are automated. |
| F10.02 (visual), F12.01, F12.02, F12.03, F12.04, F12.05 (visual) | What remains is how things look (pie / colour, band, palette, pop-out windows); the numbers are automated. |
| F10.03 (hover) | The threshold is shown only in a bubble's hover; `--print-expected` prints `bubbleAutoThreshold`. |
| F11.03 (drag) | Resizing by dragging a header edge (the dialog width and the reload are automated). |
| F11.04 (playing) | A reset profile counting later prints needs the replay playing; the paused-reset case is automated. |
| F11.05 (settlement) | The replay recording has no dated settlement (`SP`); prior settlement needs a live session. |
| F13.03 / E15, F13.04 / E16, F13.05 (TD Wall) / E10, E20, E08, E09, E11 | TD Reload, Liquidity Scan, Wall, Regime / Liquidity Tracker, Pace & Pressure, Effort, ORP: definition-heavy studies with no independent re-implementation in the harness yet (judged against DEFINITIONS' worked examples). |
| E04, E05 | Chart library study values are readable only in the hover / Inspector; `--print-expected` prints the session profile POC / VAH / VAL for E05. Better done with the chart-study checks (acceptance/charts). |
| E02, E03, E06, E12, E13 | Point to F09 / F15 rows (other batches). |
| E21–E33 | Schwab chains (Schwab data). |

## Container results (harness checks, not acceptance)

Hub from this branch on a temp runtime (`TRADEDESK_DESK_RUNTIME`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790), headless Chromium from `/opt/pw-browsers`; synthetic fixture (`make-fixture.mjs`, 12 instruments, 2026-10-12 08:20–09:30 CT) plus `flow-fixture.mjs` sweeps; target 09:25:00 CT, primary ESZ6 (104,375 prints; MBO ready; 2,881 book samples).

- `run.mjs --suite flow`: **71 PASS, 1 FAIL** (48 core incl. HARNESS-RESTORE PASS; flow 23 PASS, 1 FAIL = FL-LIQFLOW, the desk defect below; 16 of its 20 bars equal, the 4 others are the defect). HARNESS-RESTORE PASS (replay closed, watch list and saved replays as before). Whole run 68 s.
- Same command on the plain fixture (no injected sweeps): **70 PASS, 1 FAIL, 1 SKIP** — FL-SIG-SWEEPS SKIP (0 sweeps on both sides), FL-LIQFLOW FAIL (same defect), everything else PASS.
- `run.mjs --suite flow --perturb-flow all`: **all 24 flow checks FAIL** as they must, no check errored, core 48 PASS, restore PASS.
- Gates: `npm run typecheck` 0, `npm run build` 0, full `npm test` **1,210 tests, 1,198 pass, 12 fail** — exactly the guarded-environment set (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); new `tests/acceptance-flow.test.mjs` 6/6.

## Desk defects found (not fixed here)

1. **Coarse heat column `e` differs between hub and browser (F12.03, also F12.04 coverage / regime).** Step: FL-LIQFLOW, fixture replay at 09:25:00 CT, ESZ6 heatmap + Liquidity added − removed pane. Expected (HEATMAP#data / #flow, DEFINITIONS C7): a step is a gap only after 5 s without any book update. Measured: 4 of 20 15-s bars marked `gap` with reduced values (e.g. bar 14:20:15Z: shown added 28 / removed 91 / gap; expected 42 / 106 / no gap) while the 250 ms columns of those seconds show 4–24 updates/s. Cause seen: `Market.sampleHeat` gives the hub's 2 s column the `e` of the last 250 ms column (`coarse.e = column.e`), while `MarketStore.appendCoarse` (browser, live) uses the mean over the 2 s. After any snapshot (seek, reopen, page reload) the coarse series is the hub's, so three 2 s samples whose last 250 ms were quiet read as a 5 s "stale book" — the same instant shows differently live and after a reload. Fix belongs to the hub (or the doc, if the 250 ms rate is intended).
2. **Doc wording (not a code defect):** DEFINITIONS F10.05 / Speed of Tape and HEATMAP#flow say *source* time for the instant speed and for linking removals to prints; the desk uses placement time (TAPE.md#speed says placement). The harness follows the desk / TAPE.md; they differ only for late prints.

## Limits

- Bubbles: the first visible bar comes from the statistics grid (`from`), aligned at the newest bar with tape-only 1-min bars; a first bar before the tape counts every recorded print.
- FL-SIG-SEEK's "known by then" set and cumulative totals use the desk's own signal list (with `hist`) at the target, so they test causality and the panel's sums, not detection; detection is FL-SIG-SWEEPS / -ABSORPTION / -ICEBERG. Iceberg checks verify native over-fill evidence only (refill / re-add evidence is not re-derived). The MBO panel lists the newest 40 signals; model / version is checked on those.
- Signals are compared from the oldest signal the store still holds when the hub's 4,000-signal list is full.
- FL-LIQFLOW uses the desk's own 2 s sample times (values, update rates and prints independent); the last 20 drawn bars inside the tape.
- Books are rebuilt from the replay's start (00:00 UTC) as the replay does; a recording whose book image predates the day would be judged the same way on both sides.

## Desk command (PowerShell, `C:\Users\doubl\Projects\TradeDesk`, desk running)

```powershell
node scripts\acceptance\run.mjs --suite flow --channel chrome --headless
node scripts\acceptance\checks\flow.mjs --print-expected            # values for the manual steps (ESZ6, 11:58:00 CT; --key / --at to change)
```

Report: `runtime\acceptance\<date>\run-<time>\report.md` (flow checks carry `suite: flow`). Suggested for RUNBOOK#final-acceptance: the first line above beside step 1.
