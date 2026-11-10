# Desk acceptance fixes — October 22, 2026 (PRs #25–#38)

Claude (PM) and its helper agents, on Kevin's desk with the acceptance harness (`scripts/acceptance/`). Evidence on the desk PC:
`runtime\acceptance\2026-10-22\` (reports, CPU profiles) and `runtime\claude-evidence\` (run logs). Figures are desk figures unless
marked container.

| PR | Branch | Found by | Cause | Fix | Engine |
|---|---|---|---|---|---|
| #25 | `fix/seek-delivery` | BUD-SEEK-CKPT / FWD delivered 354 s / 258 s | a window over the 32 MB backlog marked every watched market stale, so a 12-instrument replay's ~250 MB of snapshots re-sent itself without end | stale markets wait for the socket to drain; only markets with a payload are marked; a window's large snapshots built one after another; a replaced market's build dropped | v13 |
| #28 | `fix/renko-forming` | CH-RENKO | the forming brick showed traded open/close | forming brick at its brick level (chart and server synthetic bars) | v13 |
| #30 | `perf/seek-under-load` | CKPT 2.0 → 55.8 s at the open | background pieces (merges, snapshot builds) took every event-loop turn; replay file steps advanced ~25/s | background turns rest during foreground replay work; verified reads kept; fewer dependent I/O steps | v13 |
| #30 | `fix/coarse-book-speed` | FL-LIQFLOW | the hub's 2 s heat column took the book speed of its last 250 ms column (browser: mean) → false stale-book gaps | mean of the fine columns of its 2 s | v14 |
| #30 | (platform fixes) | PL-PRESETS, observations | presets left gamma flags; 6J tick shown as 5e-7; journal header kept a deleted import | presets restore; plain decimals; latest-import fields follow the newest kept import | — |
| #32 | `fix/iceberg-peak` | FL-SIG-ICEBERG (90 of 233 false) | an MBO image on a ready book (resubscription without a GAP; 2026-10-12 16:12) was ignored: stale orders stayed, image orders unknown until filled | an image starts a rebuild whenever it comes | v15 |
| #33 | `fix/supervisor-state` | `TradeDesk.cmd status` said "stopped" | an older supervisor finishing its stop overwrote the newer one's state | the newer supervisor's state stands | — |
| #34 | `fix/harness-mbo-image` | FL-DOM-MBO after #32 | the harness reader had the same image rule (crossed stale book) | reader rebuilds on an image | harness |
| #36 | `perf/live-render` | live 12/6/3: frame p95 845 ms | chart render 88 % of the main thread: heat image and big-trade bubbles recomputed every frame / print | incremental bubbles (BigTradeTracker), kept heat frames repainted from the first changed column, VWAP / bar statistics / tape speed kept | — |
| #37, #38 | `perf/reopen-desk`, `perf/reopen-desk2` | reopen at start exact 95 s, cold 107 s | start-up recording scan and back-fills shared the loop; no seek index for saved positions; verified-read cache empty after a restart; readers' open was 130–261 dependent iterations | scan waits for foreground work; verified reads persisted (`runtime/desk/verified-reads.json`); saved positions seek-indexed; coverage walks beside the readers, larger resume chunks; hub threadpool = logical CPUs; open timing detail in `budgets.lastOpen.phases.readers` | — |

Desk results after the fixes: seeks 4/4 PASS (RTH and after the close); reopen exact 9.0 s / cold 49.8 s PASS (45 s after a start);
`--suite charts,flow` 105/105; `--suite platform` 27 PASS + journal 5/5 on an isolated runtime; live 12/6/3 10 PASS / 3 FAIL (long
tasks, data latency, hub stalls right after a restart). Open: keyframe seek in the first minutes after a start (4.1–4.9 s vs 2 s);
the live residuals (re-measured by the October 23 endurance run); PL-DAY-COVERAGE needs a fully recorded day.

Operational lessons: start the desk from a remote session outside its process tree (`Invoke-CimMethod Win32_Process Create`;
a Claude app update at 07:35 CT ended the desk with the shell, recording gap 07:35–09:01); never run a second hub against the
live recording folder (use a copied day in its own runtime, as the isolated journal run did); never `pkill` by pattern in the
shared container.
