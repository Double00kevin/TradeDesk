# Final-acceptance harness — `feat/acceptance-harness` (wave 5)

October 22, 2026 · Claude Code cloud session · built on main 6a1e265 · **offline / container only: nothing here is acceptance.**

## Outcome

Everything Claude needs to run final acceptance on Kevin's desk PC, as four scripts and a matrix:

| Piece | What it does |
|---|---|
| [docs/ACCEPTANCE.md](../ACCEPTANCE.md) | Generated from `scripts/acceptance/matrix.mjs`: all 132 Complete rows outside the licensed-data appendix (88 F rows F06.01–F19.08, 28 E records, 16 additional retained capabilities incl. F01–F05) → automated check id(s) and/or one manual step, the data each needs (2026-10-12 recording, live RTH, Schwab, Kevin's files) and pass criteria. 28 automated check ids are described there. A test fails if a PROJECT row is missing, a check id is unknown, a manual step is not one line, or the document is not regenerated. |
| `scripts/acceptance/run.mjs` | Correctness on the recording. Fresh browser profile (Chrome / Edge via `--channel`), desk opened with `?acceptance=1`, replay of the day opened and sought to the target (default 11:58:00 CT), its own panels in one tab group (5 m candles with statistics grid + session profile + CVD histogram pane, 5 m footprint, TPO column, 500 T, 1,000 V, DOM with VWAP column, Time & Sales, Session stats for the other 11 instruments). Each panel is shown in turn (a background tab draws nothing), read through the hook, screenshotted, and compared with values re-derived from the recording files. Checks: RP-CLOCK, RP-TAPE, RP-SESSION (every instrument), CH-TIMEBARS, CH-TICKBARS, CH-VOLBARS, CH-PROFILE, CH-CVD, CH-FOOTPRINT, CH-TPO, DOM-BBO, DOM-VWAP, TAPE-NEWEST, WS-POPOUT (three panels popped out, then returned by closing their windows), HARNESS-RESTORE. `--perturb` (refused with `--label desk`) removes one expected print to prove the checks can fail. |
| `scripts/acceptance/lib/recording.mjs` + `expect.mjs` | The independent expected side. Reads `runtime/live-store` segments itself (hour/part order, all gzip members, a cut-off segment read to its last complete line and reported), rebuilds the tape from the documented rules (images and size-0 prints skipped, late prints placed at the previous time, HTO/HTE back-fill merged by (time, price, side) group with the held-quantity and ambiguity rules, cut by receive time), and computes session totals, time / tick / volume bars with the statistics-grid values, footprint cells, volume profile POC / value area (pairs rule), TPO profile, VWAP, IB, BBO and an order-independent tape digest. Imports nothing from `server/` or `src/`. |
| `scripts/acceptance/budgets.mjs` | DEFINITIONS budgets. `--phase live`: the 12 / 6 / 3 workload (`lib/workload.mjs`: 3 charts + 3 DOM + 3 Time & Sales in the main window, one chart in each of 3 child windows, windows tiled side by side so none is covered) on live instruments with scripted wheel / click / key input every 2 s; frame time and long tasks per window, input latency, live data latency, JS heap per window, hub post-GC heap / RSS, stalls ≥ 1 s. `--phase seeks`: cold first seek (a replay range of its own, a few µs after midnight, so no keyframe or checkpoint exists), seek back into the replayed range (checkpoint), forward seek with delivery to 12 / 6 / 3 (warmed), keyframe seek (second replay of the same range); each judged only if the desk served it the way the row means (status `budgets.lastSeek.kind`), else SKIP. Leaves two replays paused for `--phase set-aside` (desk stopped: moves only the cold one's checkpoint and its own range's keyframes into the run folder) and `--phase reopen` (exact reopen with checkpoint; cold reopen). |
| `scripts/acceptance/endurance.mjs` | 6.5 h sampler on the same workload: every 60 s one NDJSON line (hub memory, post-GC heap samples, stalls, heartbeat-lost exits, recorder lines / failures, feed gaps; per-window frame / input histograms and long tasks; live data latency histogram; JS heap per window; new `server.log` stall / heartbeat lines), one input every 10 s. `summary <file>` merges the histograms and judges every budget plus growth hour 1 → end (hub post-GC ≤ 10 % or ≤ 200 MB, browser ≤ 15 %) and losses; a run shorter than 6.5 h is labelled so. |
| `lib/budgets.mjs`, `lib/measure.mjs` | Budget numbers from DEFINITIONS, nearest-rank percentiles, mergeable histograms (0.25 ms bins to 50 ms, 5 ms to 1 s, 250 ms to 60 s; a percentile is an upper bound within one bin), the judgements, the sampler. |
| `src/desk/acceptance-hook.ts` (new, one import line in `main.ts`) | `window.__tdAcceptance` (frozen), installed only when the URL has `?acceptance=1`; otherwise the module does nothing. Read-only: stores (tape length, session totals, BBO, replay position), panels (kind, market, window, last completed draw `rendered()`, every `data-*` inspection attribute), an order-independent tape digest and raw rows, and metrics (rAF frame intervals per window incl. pop-outs, long tasks, Event Timing input latency, live data latency = print receive time → the first completed draw of a panel holding that store version, main-window JS heap). It never writes desk state; panels are opened by the harness through the existing `window.tradedesk.workspace` handle. |
| `server/desk/hub-metrics.mjs` (new) + `GET /api/desk/metrics` in `server/hub.mjs` | **No metrics route existed; this adds one.** Read-only JSON: memory, peaks, heap after each GC (perf_hooks `gc` observer), event-loop delay histogram and per-minute maxima, stalls ≥ 1 s (100 ms lag checker), the desk's own StallWatch stalls (> 2 s), Rithmic bridge heartbeat-lost exits (status polled each second), recorder lines / failures, per-market trade / gap counters, replay budget timings. Observes only; timers unref'd; stopped at hub stop. |
| `scripts/acceptance/make-fixture.mjs` | Small synthetic recording (desk simulator + recorder, 12 instruments, 70 min of 2026-10-12 08:20–09:30 CT, with HTO / back-fill) for container runs only. |

No desk behaviour changed: the hook is inert without the flag, the route is GET-only and read-only, no replay-engine, chart drawing, DOM / tape / MBO, pattern, alerts, Schwab or GEX source was touched (`desk-replay-engine-lock` passes). `package.json`: dev dependency `playwright-core` 1.56.1 (no browser download; Windows uses installed Chrome / Edge) and `acceptance:*` scripts.

## Restoring what the harness changes

Its own browser profile (created fresh under the run folder, deleted at the end) holds its layout and browser storage, so Kevin's layout and storage are never touched. On the server it records the watch list and saved replays before the run; at the end it empties its own layout, closes the replays it opened, removes instruments its panels added to the watch list, reloads, and checks the watch list and saved replays equal the starting ones (HARNESS-RESTORE). Left behind by design: keyframes and seek indexes the desk writes for the harness's replays (`runtime/live-store-derived`, pruned with their day under the D3 budget) and, after `set-aside`, the moved files in the run folder. The seeks phase intentionally leaves two replays open for the reopen phase, which closes them.

## Checks actually run (container, isolated runtime, simulator fixture — harness checks, not acceptance)

Desk started from this branch with `TRADEDESK_DESK_RUNTIME=<scratch>`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790, headless Chromium 1194 from `/opt/pw-browsers`; fixture 1.32 M recorded lines, 12 instruments.

- `run.mjs` at 09:25:00 CT: **48 PASS, 0 FAIL, 0 SKIP** — RP-CLOCK / RP-TAPE / RP-SESSION on all 12 instruments (ESZ6 tape 110,901 prints, 241,043 contracts, digest equal; 100,275 back-fill rows merged), 25 five-minute bars × 9 grid rows, 180 tick and 180 volume bars, profile POC 25965 / VA 25949–25971 / total 241,043, CVD 23,505, footprint 17 bars, TPO prices / TPOs / periods / VA (POC not compared: 2-way tie, reported), DOM BBO and VWAP, Time & Sales newest row, three pop-outs and their return, restore. Replay open 0.8 s, seek 11.5 s.
- `run.mjs --perturb` (one 1-contract print removed from the expected side): 9 checks FAIL as they must (RP-TAPE, RP-SESSION, CH-TIMEBARS, CH-TICKBARS, CH-VOLBARS, CH-PROFILE, CH-CVD, CH-FOOTPRINT, DOM-VWAP); the rest PASS.
- `budgets.mjs --phase live --minutes 2` on 12 simulator instruments: mechanics complete (4 windows sampled, 25,524 latency samples, CDP heap per window, hub metrics). The numbers are the container's (software rendering, shared CPU): frame p95 105–120 ms, input p95 155 ms → FAIL here; hub post-GC peak 1,077 MB, RSS 1,543 MB, no stall ≥ 1 s, recorder failures 0. Not desk evidence. Found and fixed during this run: live data latency was first reported in µs, and counted back-fill rows' old receive times; now ms and only prints appended by the tick (single-chart check: p50 33 ms, p95 58 ms).
- `budgets.mjs --phase seeks` / `set-aside` / `reopen` (desk stopped and restarted in between): cold first seek served "forward" 18.1 s (delivered 18.1 s), checkpoint seek 2.8 s, forward warmed 5.3 s delivered to 12 / 6 / 3, keyframe seek served "keyframe" 4.9 s round trip (server 2.75 s) → FAIL here; exact reopen served "reopen-checkpoint" 4.2 s (server 0.61 s), cold reopen served "reopen-replay" 14.6 s / delivered 16.9 s; set-aside moved exactly the cold replay's checkpoint and 12 keyframe folders; restore closed the reopened replays.
- `endurance.mjs --hours 0.05 --every 30` + `summary` (3 min, 12 simulator instruments): 8 samples written and judged, labelled "shorter than the 6.5 h RTH run", growth SKIP (no hour-1 baseline). Container figures only: frame p95 33.5 ms, input p95 100 ms, live data latency p95 130 / p99 230 ms (38,060 prints), JS heap ≤ 104 MB per window, hub post-GC peak 1,326 MB / RSS 1,822 MB, no stall ≥ 1 s, 0 recorder failures, 0 heartbeat exits.
- Hub log during these runs: `event loop stalled 2,4xx ms (running: sim history merge …)` when the 12 simulator instruments were first watched — the simulator's 3 h back-fill merge; noted for the acceptance wave (the live Rithmic back-fill is a separate path, measured by the endurance run's stall budget).

Gates: `npm run typecheck` 0, `npm run build` 0, full `npm test` **995 tests, 983 pass, 12 fail** — exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3), as on main (982 / 970 / 12 measured first in this session); `desk-replay-engine-lock` passes. New tests: `tests/acceptance-harness.test.mjs` (13): reader (segment order, members, ranges, cut-off segment, types filter), tape rules, back-fill merge (whole groups, held quantity, past-first-live rows, ambiguity, merge at HTE / HTF), sessions across DST, hand-worked bars / statistics / threshold bars / VWAP / IB, value area (lower POC tie, pairs, upper on equal sums, untraded price, middle tie for TPO), tape digest, budget math (percentiles, histograms, frame allowance, long tasks per 10 min, growth pass / fail / short run), samples judged together, run helpers, matrix coverage, hub metrics (a real 1.15 s event-loop block recorded, heartbeat-lost counted per occurrence, desk object unchanged), and the hook (absent without the flag; with it, frozen and its digest equal to the harness formula, cancelled rows excluded).

## Limits (stated in the reports as well)

- Frame time is the rAF interval of each visible window; on a 60 Hz display every frame is ~16.67 ms, so a frame counts within 16.7 ms up to +0.3 ms (vsync timestamp quantisation; raw percentiles always shown). A covered or minimised window draws nothing and gives no samples — keep the harness windows visible.
- Input latency uses the Event Timing API, which reports interactions of 16 ms or more; counted inputs without an entry are filled in at 16 ms (upper bound).
- Live data latency starts at the print's receive time from the source line (field 10, set by the bridge on the same PC): it includes bridge → hub → browser → draw. A tick whose market no visible panel draws within 10 s is dropped (counted).
- Browser heap per window is CDP `JSHeapUsedSize`; same-origin pop-outs share the main window's renderer and JS heap, so their figures are the shared heap (judged against the 512 MB child budget anyway — conservative).
- Hub "post-GC heap" is `heapUsed` read in the `gc` observer callback (just after a collection, not a forced one).
- Expected tape: rows with the same time are compared as a multiset (order inside a time tie is not checked); where the back-fill rule finds a group ambiguous it inserts nothing and counts it (`ambiguousGroups` in RP-TAPE) — a desk difference there shows as FAIL with the count.
- Session start is the latest 17:00 Chicago (CME/CBOT/NYMEX/COMEX evening open); the harness has no holiday calendar — targets on a holiday session need the matrix's manual step.
- TPO POC is compared only when it is not tied (tie rule "nearest the middle" re-derived, but a tie is reported, not judged); the TPO uses the column's default (ETH, 30 min).
- `run.mjs` reads bars from what the chart drew with "follow" on: the statistics grid's visible bars aligned at the newest bar (anchored by the drawn last-bar start). Bars left of the visible range are not compared.
- Cold first seek uses a range starting a few µs after midnight UTC (needs no recorded message before it — true for 2026-10-12, whose first record is after 02:00 UTC); seek kinds the desk served differently are SKIP, never PASS.
- Exact / cold reopen need one desk stop / start (Claude may do it, October 21 rules).
- Workload layout uses the first 12 watched instruments (`--ids` to choose); child windows tiled right of the main window (`placeWindow` via CDP); multi-monitor placement and DPI changes stay manual (F19.08 step).
- 104 of 132 rows still need their one-line manual step on the desk; no row is accepted by these scripts alone.

## Commands Claude runs on the desk (PowerShell, `C:\Users\doubl\Projects\TradeDesk`)

After merging, `TradeDesk.cmd` (its start runs `npm ci` once for `playwright-core`). Then, with the desk running:

```powershell
node scripts\acceptance\run.mjs --channel chrome
node scripts\acceptance\budgets.mjs --phase live --channel chrome --minutes 15      # during RTH
node scripts\acceptance\budgets.mjs --phase seeks --channel chrome
.\TradeDesk.cmd stop
node scripts\acceptance\budgets.mjs --phase set-aside
.\TradeDesk.cmd
node scripts\acceptance\budgets.mjs --phase reopen --channel chrome
node scripts\acceptance\endurance.mjs --channel chrome --hours 6.5                  # start before 08:30 CT
node scripts\acceptance\endurance.mjs summary runtime\acceptance\<date>\endurance-<time>\endurance.ndjson
```

Then the manual steps of docs/ACCEPTANCE.md, row by row. Reports: `runtime\acceptance\<date>\…\report.md`. Same commands in [RUNBOOK](../../RUNBOOK.md#final-acceptance).

## Desk checklist for Claude's merge

1. `run.mjs` on the desk: expect RP-TAPE equal on all 12 instruments; any difference → compare `tapeRows` with the reader (`ambiguousGroups`, time ties).
2. `budgets.mjs --phase live` during RTH with the windows uncovered on Kevin's monitors.
3. Seeks + reopen across one restart; check each "served as" matches.
4. Endurance on a full RTH session; `summary`.
5. Confirm the hook is inert on the normal desk URL (no `__tdAcceptance` without `?acceptance=1`).
