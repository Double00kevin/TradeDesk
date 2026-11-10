# perf/start-and-live-budgets — start-up and live budgets (plan batch 4)

Cloud session, October 23, 2026 (container, 2 vCPU). Rows: **F15.06** (keyframe seek right after a desk start), **F19.08**
(live 12/6/3 residuals right after a restart) and the **hung-hub watchdog** for Full trading-day coverage. No replay-engine
file or fingerprinted method changed (engine v15 lock passes); `OWN_STUDIES_VERSION` untouched. Replay digests identical
to main (`scripts/bench/replay-digests.mjs` on main and on the branch: only the `root` field differs). **All figures below
are container figures — not acceptance.** PROJECT row states are unchanged (the PM sets them from desk results).

## What was built

### Hung-hub watchdog (Full trading-day coverage) — [definition](../DEFINITIONS.md#hub-watchdog)
- `scripts/desk/supervisor.mjs`: every 5 s the supervisor pings the hub over IPC; a hub that said it answers pings and has
  answered nothing for 60 s is logged ("HAS NOT ANSWERED ITS HEARTBEAT for N s …, last hub figures …"), ended (SIGKILL /
  TerminateProcess) and restarted like an unexpected exit (5/15/60 s, ≤ 5 an hour). `supervisor.json` restarts carry
  `cause: 'hung'`, `silentMs`. Never ended: a hub that answers (late is fine), a stopping hub (its message, stop file,
  signal), before its first `ready`, a hub that does not answer pings (older hub), a closed IPC channel.
- `server/desk/supervised.mjs`: the hub answers `{t:'ping'}` with `{t:'pong'}` from its event loop; `ready` says
  `heartbeat: 1`; restart notice for a hung hub: "restarted at HH:MM after the hub stopped answering its heartbeat for N s
  (ended by the supervisor)" (Diagnostics, server.log).
- `scripts/desk/TradeDesk.ps1` (status): a hung-hub restart reads "hub ended by the supervisor (no heartbeat answer for N s)"
  instead of "unexpected exit" (the .ps1 tests were not run here: no PowerShell in the container).

### F15.06 — keyframe seek right after a start
Diagnosis (container, `reopen-at-start.mjs --kf`, 12 instruments of the synthetic full-scale 2026-10-12; `--hog 60` puts 60 ms
of other main-thread work in every event-loop iteration, as the desk's first minutes after a start): the seek's time was
chains of dependent event-loop steps, each paying one busy iteration:
- `server/desk/keyframes.mjs`: a keyframe file is read in **one read** (`readWholeFile`; `fs.readFile` read 512 KiB per
  iteration) and decompressed in **one output chunk** (`decompressKeyframeBody`; 4 MiB chunks were one callback per
  iteration). New keyframes record `rawBytes` (older ones estimate it; same bytes either way). One 20 MB keyframe under a
  busy loop: 59 → 9 iterations (test).
- `server/desk/service.mjs` `loadKeyframeStates`: instruments decoded **in the order their reads finish** (was key order:
  MNQ, the largest file, first, with the loop idle meanwhile); same states, in key order.
- `server/desk/service.mjs` saved-replay list (`runtime/desk/replays.json`, a few KB, written before every seek/step/
  pause/open reply): synchronous read/write/rename instead of ~9 dependent asynchronous steps — 0.6 s of a busy-loop keyframe
  seek's reply was this write. Same file, same failure messages (`writeReplaysFile` still overridable for tests).
- Tried and dropped: longer decode slices for foreground work (adaptive `stepped`): no measurable gain once the reads were fixed.

### F19.08 — live budgets right after a restart (hub side)
- `server/desk/service.mjs` **merge lane** (`mergeLane`, `nextMerge`, `mergesWaiting`) — [rule](../DEFINITIONS.md#start-up-order):
  large live history merges (≥ 50,000 rows: the back-fills of a desk start) run one at a time, the smallest waiting one next.
  A market's live lines wait from its HTE to its merge's end in any case (that order is what a replay gives); side by side,
  the twelve merges took turns piece by piece and every market waited about as long as all of them. Each merge's result is
  unchanged (test: digests equal to merging alone; a waiting market is untouched).
- **Stall evidence for the desk re-measure** (the ~1.25 s stalls did not reproduce in the container):
  `server/desk/stall-watch.mjs` — `measure(label, fn, minMs = 100)` names a timer job that ran long with its time,
  `runningBetween()`, GC pauses observed and added to the stall line when they are ≥ 100 ms or ≥ a quarter of the stall ("…; GC 300 ms"); the desk's StallWatch now logs every
  stall **over 1 s** (the budget; was 2 s). `service.mjs`: flush, heat sampling, alerts, status broadcast, gamma tick and
  recorder flush are measured; source lines are timed per burst (`handleTimed`: "rithmic lines 2,400 (1,180 ms)").
  `server/desk/hub-metrics.mjs`: `/api/desk/metrics` stall entries carry `running` and `gcMs`, so the budgets/endurance
  harness's `samples.ndjson` names each ≥ 1 s stall.
- Not changed (recorded as open): the browser-side cost of a full-day snapshot after a merge (see open items).

### Benches
- `scripts/bench/start-load.mjs` (new): a started desk with the live load (simulator, 12 instruments, depth + MBO, recorded,
  one live window + three child windows) and a desk start's twelve back-fills (Kevin's day sizes, MNQ 1.4 M rows) on the same
  markets; latency (source time → the flush that sends the tick) per phase, stalls with the desk's stall log, GC, snapshot
  sizes, `--profile S` CPU profile. `--one-phase` reports merges and the snapshots after them together.
- `scripts/bench/seek-budgets.mjs --state FILE` writes `reopen-state.json` for `reopen-at-start.mjs`.
- `scripts/bench/live-load.mjs`: history rows (`T … 'H'`) are not counted as live data.

## Container results (not acceptance)
Keyframe seek after a start (`reopen-at-start.mjs <busy runtime> <snapshot> --kf --only none`; ms = controlReplay to reply):

| | main (feedc75) | branch |
|---|---|---|
| idle start: reply / server | 2,075 / 2,062 ms | 1,848 / 1,842 ms |
| `--hog 60`: reply / server | 7,284 / 6,716 ms | 4,087 / 4,080 ms |
| `--hog 60` phases | find 630, states 5,770, readersOpen 2,065 | find 636, states 2,935, readersOpen 3,128 |
| `--hog 60` replay open (before the seek) | 1,792 ms | 961 ms |

Now the readers' open (a chain of ~20 dependent I/O steps in recorder/seek-index) is the longest part under a busy loop.
The desk does the idle case in 0.78 s (≈ 2.7× this container), so the desk's start-up figure should drop from 2.5–2.7 s
server / 4.1–4.9 s to state towards ~1.5 s; the desk re-measure decides.

Start-up live latency (`start-load.mjs --rate 600 --scale 1 --one-phase`, source → flush, from the first HTE until all
snapshots are sent), three runs each:

| | p95 | p99 | max | ticks |
|---|---|---|---|---|
| main | 813 / 411 / 464 ms | 1,786 / 1,796 / 1,886 ms | 2,172 / 1,904 / 1,915 ms | 227 / 243 / 235 |
| branch | 360 / 352 / 387 ms | 982 / 925 / 1,088 ms | 1,224 / 1,216 / 1,254 ms | 314 / 343 / 282 |

Steady state after the back-fills (both): p95 67–68 ms, no stall ≥ 130 ms. Hub stalls: none over 1 s from hub code in any
run (the one 1.1 s stall in each run is the bench generating its scenarios, phase "setup"). A full-day MNQ snapshot (1.4 M
prints) is 17.9 MB; building it takes ~330 ms in pieces and `JSON.parse` of it ~190 ms in Node.

## Tests (focused; each fails on main where it fixes something)
- `tests/desk-hub-watchdog.test.mjs` (7, new): fake hubs on a hand clock (60 s silence → ended and restarted after 5 s with
  cause and figures logged; answers 55 s apart for an hour → never ended; six never-ended cases), hub side ping/pong and the
  notice, and real Node: a hub whose loop blocks for good is ended and restarted with the notice; a hub with repeated 1.2 s
  stalls keeps running. (New module behaviour: all fail on main.)
- `tests/desk-start-budgets.test.mjs` (5, new): keyframe read 59 → 9 iterations under a busy loop, same bytes (fails on main);
  keyframe seek state identical, reply ≈ seek time, states in key order; replay-list save 10 → ≤ 1 iterations (fails on
  main); merge lane: one merge at a time, smallest waiting next, results equal to merging alone, a waiting market untouched
  and its line applied after (fails on main); stall evidence: measure/GC/1 s threshold/line bursts/metrics entries (fails on main).
- Re-run green during the work: desk-launcher-supervision, desk-replay-engine-lock, desk-backfill-equivalence, desk-backfill-stall,
  desk-bridge-lifecycle, desk-core, desk-feed-drop, desk-history-merge, desk-seek-under-load, desk-replay,
  desk-shutdown-persistence, desk-shutdown-outcome, desk-reopen-at-start (94/94).
- `tests/helpers/replay-fixtures.mjs` `shutdown()` now also waits for a keyframe write that re-ran and for the background
  seek-index builds: with the replay list saved synchronously, `desk-replay-seek-delivery` reached its temp-folder removal
  while a seek index was still being written (ENOTEMPTY; both tests' bodies passed). A test-helper race, not a desk change.
- `npm run -s typecheck`, `npm run -s build`: clean. Full `npm test`: 1,271 tests, 1,259 pass, 12 fail — exactly the 12 known guarded-environment failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3).

## Open items
- **Browser side of F19.08** (main-window long tasks 2 in 6 min, data latency p95 855 ms): after each back-fill merge every
  watching window gets a full snapshot (MNQ 17.9 MB JSON; one `JSON.parse` ≈ 190 ms in Node, plus the store's decode and the
  redraw) — likely the start-up long tasks. Not changed here (protocol change: a binary or chunked tape for large snapshots,
  or an insert message after a merge, touches net.ts/store.ts/pop-outs/tools). Decide after the desk re-measure.
- **Readers' open under a busy loop** (~20 dependent steps; now the longest part of a keyframe seek at a start).
- The ~1.25 s desk hub stalls did not reproduce here; the new stall lines name their cause on the next desk run.
- TradeDesk.ps1 status line for a hung-hub restart: not run (no PowerShell here); `tests/desk-launcher-supervision.test.ps1`
  on the desk.
- Watchdog thresholds (5 s / 60 s) are TradeDesk's own; Kevin may change them.

## Desk commands for the PM (Kevin's desk; PowerShell in the repo folder)
1. Install: merge, `npm run build`, `TradeDesk.cmd stop`, start the desk outside the session's process tree
   (`Invoke-CimMethod Win32_Process Create` with `cmd.exe /c TradeDesk.cmd`). Note the start time.
2. Within 2 minutes of the start (the first-minutes case of F15.06):
   `node scripts/acceptance/budgets.mjs --phase seeks --label desk` — judge BUD-SEEK-KF (≤ 2 s to state);
   `report.json` → `results['BUD-SEEK-KF'].rebuild.ms` has find/states/readersOpen.
3. Restart again, then within 2 minutes (F19.08 right after a restart):
   `node scripts/acceptance/budgets.mjs --phase live --minutes 6 --label desk` — long tasks, data latency p95, hub stalls;
   any hub stall over 1 s now has its cause in `samples.ndjson` (`hub.stalls[].running`, `gcMs`) and in server.log
   (`[desk] event loop stalled … (running: …; GC … ms)`).
4. Watchdog check (optional, a few minutes; no recording loss beyond ~70 s): `TradeDesk.cmd status` shows supervision on;
   the real-Node tests cover the hang. A manual hang test is not needed on the live desk.
5. The October 23 endurance run re-measures the live residuals over 6.5 h (END-RUN; stall lines name causes).
