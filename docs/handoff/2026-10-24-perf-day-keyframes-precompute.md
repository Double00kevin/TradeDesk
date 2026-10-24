# perf/day-keyframes-precompute — a cold replay of a full, busy recorded day within its budgets

Cloud session, October 23–24, 2026. Branch `perf/day-keyframes-precompute` = `fix/full-day-replay` (a90ec74, engine v16) merged
with `main` bb42091 (83c99f5), plus this batch. **Replay engine stays v16**: no fingerprinted source or method changed (the lock
test passes unchanged), the keyframe format is unchanged (day sets are ordinary format-2 keyframes plus a `day.json` manifest
beside them). Replay results are the same (proofs below). Measured on Kevin's desk PC (TheBrainsV9) on the copy of the
2026-10-23 recording (`runtime\acceptance\fullday-replay\rt`), headless bench and an isolated hub (port 8772); the main desk on
8740 was not touched. PROJECT row states unchanged.

## Design as built (the PM's decision, TradeDesk's own rule: [DEFINITIONS](../DEFINITIONS.md#day-keyframes))
- **Background job** (`server/desk/day-keyframes.mjs` `DayKeyframes`, one per `DeskService`, started 60 s after a desk start).
  For each complete UTC day (15 min after its end) among the newest **3** recorded days, for every recorded instrument of every
  source, a **worker thread** replays the Replay panel's whole-day range (00:00:00 → 23:59:59.999999 UTC) with the existing
  `replayInstrument` (replay-worker.mjs) and writes a keyframe every **30 minutes** of replay time (to one spacing after the
  instrument's last message), then seek-indexes every closed segment of the day (seek index or piece index for damaged ones).
  The keyframes land in the replay's own keyframe context folder (engine version, source, instrument, range start, heat grid,
  market settings, signal options, exchange calendar), so v16 → v17 or a settings change never uses them; the job removes
  keyframe folders of other engine versions. `day.json` lists the day's times, the seed, the seeds proven, build figures.
- **Seeds.** A replay's markets are seeded by the first message of all its instruments (`ReplaySession.open`), which depends on
  the instruments opened together. A day set is built with its own instrument's first message; for every earlier first message
  of the day's other instruments the worker replays the instrument again with that seed up to the 5-minute grid time after its
  first live print and compares the full market state with its own run (`stateHash`: every value in order, Maps/Sets in order,
  typed arrays by bytes, shared structure, class names; plus line count, last receive time, next grid time). Equal → the set
  serves that seed (same state + same lines ⇒ same state later). First version compared the V8-serialized bytes: 5 of 61 seeds
  were refused only because V8 wrote the same number as an integer in one run and a double in another (decoded states equal,
  container check on staged 6SZ6/6JZ6 hours); with `stateHash` all 61 seeds of 2026-10-23 are proven.
- **Seek path** (`DeskService.findKeyframe`, not fingerprinted): a part whose seed differs from the replay's is accepted only
  when its manifest proves that seed (`seedServes`); the position carries the replay's own seed. So a cold seek and a reopen at
  a saved position start from the newest day keyframe at or before the target — including the Replay panel's whole-day range.
  A seek served from a day keyframe is judged against the cold-seek budget (new kinds `day-keyframe` / `reopen-day-keyframe`,
  60 s; `replay-budgets.mjs`), not the 2 s keyframe-seek budget, which stays for keyframes a replay of the range wrote.
- **Never in the way.** The worker does the replay, encodes and index builds; the desk thread only plans. It never runs beside a
  replay seek, step, open or reopen: `foreground()` ends its worker at once (memory back for the seek's workers) and it resumes
  from its last keyframe 30 s after the last one (`QUIET_MS`). It pauses (Atomics.wait on a shared control word, checked every
  20,000 replayed lines) while a replay plays, live back-fill merges wait, > 2 large snapshot builds run or the heap is above
  80 % of its budget; it ends when the hub's RSS passes 90 % of 3 GB and starts an instrument only if RSS + its worker estimate
  fits; ≤ 50 % of one core while a live source is connected; the worker heap is capped at 2 GB (`resourceLimits`); with
  nothing to build it looks again every 5 min. Status `dayKeyframes`, one `server.log` line per instrument.
- **Seek worker pool sized by memory** (`replay-budgets.mjs seekWorkersFor`, `DeskService.sizeSeekWorkers` before
  `parallelSeek`, which reads `this.replayWorkers` — now a getter: a value set by tests/benches wins): instrument worker ≈
  64 MB + 3.5 B per recorded line from the range start to the target, results held by the main thread 0.8 B/line, the largest
  run together within 90 % of the RSS budget given the RSS now; at least 1. Same results with any count (tested).
- **Retention / disk budget:** day sets for the newest 3 complete days; a day leaving them loses its sets; other-engine
  keyframes removed; `enforceDerivedBudget` (15 % of the recorder cap, 7.5 GB) removes oldest days whole first and never thins
  day-set keyframes (a day goes whole when thinning the others is not enough).
- **Harness heap:** `scripts/acceptance/run.mjs` re-runs itself with `--max-old-space-size=12288` (≤ 60 % of the PC's memory;
  `TRADEDESK_HARNESS_HEAP_MB` overrides) when started without a heap limit (checked on the desk: the child got the flag).
- **Bench:** `scripts/bench/full-day-seek.mjs --day-keyframes [--day-every-min N] [--keep-derived] [--digests]`.

## Cadence and bytes/day (2026-10-23 copy, 12 rithmic instruments + the copy's 1-h sim ES)
| spacing | keyframes / instrument | disk | build, one worker, unthrottled |
|---|---|---|---|
| **30 min (chosen)** | 43–44 | **1.24 GB** (MNQZ6 388 MB, NQZ6 219, MESZ6 144, ESZ6 140, RTYZ6 70, M2KZ6 62, 6JZ6 57, 6EZ6 45, 6AZ6 35, 6BZ6 29, 6CZ6 28, 6SZ6 21) | **772 s** (MNQZ6 269 s for 186.6 M lines, NQZ6 122 s, ESZ6 83 s, MESZ6 79 s, others 16–33 s); bench process RSS 1.1 GB |
| 15 min | 86–87 | 2.46 GB (MNQZ6 768 MB) | 843 s (MNQZ6 291 s) |

30 min was chosen: worst case at 30 min is 17.6 s to state (below), 3.4× inside 60 s, and 3 days ≈ 3.7 GB fit the 7.5 GB derived
budget with room for replay-written keyframes and seek indexes (15 min: 7.4 GB for 3 days — the whole budget).

## Before / after on the desk PC (headless bench, 12 instruments, whole-UTC-day range, `--schwab-hours`, hub heap 2,560 MB)
| | before (base 83c99f5 `ref-1`; back/forward/keyframe rows from the fix/full-day-replay handoff, a90ec74) | after (30-min day sets; `dk-3`, `dk-4`, `dk-6`) |
|---|---|---|
| Cold seek to 11:58 CT, to state / delivered (≤ 60 / 90 s) | **196.6 / 198.7 s** (from the range start; MNQZ6 194.2 s for 151.7 M lines) | **10.0 / 12.0, 9.9 / 11.9, 9.6 / 11.6 s** (from the 16:30Z day keyframe; MNQZ6 7.3–7.7 s for 6.1 M lines) |
| Cold seek, worst case: Go to 09:59:59 CT, MNQ's busiest half hour (`dk-5`) | — | **17.6 / 19.3 s** (from 14:30Z; MNQZ6 15.6 s for 12.7 M lines) |
| Seek 5 min back (≤ 15 s delivered) | 5.1–5.4 / 7.0–7.5 s | 3.3 / 5.3, 3.5 / 5.4 s (4.2 / 5.9 s at 09:55 CT) |
| Forward to the target again (≤ 20 s delivered) | 5.1–5.8 / 7.1–8.0 s | 5.0 / 7.0, 5.1 / 7.0 s (4.0 / 5.7 s) |
| Keyframe seek, second replay (≤ 2 s) | 2.25–2.66 s | **0.89, 1.02 s** (1.03 s); delivered 2.7–3.0 s — seek indexes already built by the job |
| Longest event-loop stall (none > 1 s) | 476 ms (`ref-1`), 473–499 ms | 596, 466, 464 ms (447 ms); **0 over 1 s** |
| Post-GC heap peak (≤ 2 GB) | 1.30 GB | **1.25 GB** (post-mark-compact 0.89 GB) |
| RSS peak (≤ 3 GB) | **3.28–3.49 GB** | **2.45–2.48 GB** (pool chosen 6 / 2 / 1 workers at RSS 0.2 / 1.5 / 2.0 GB) |
| Heap after the cold seek + GC / after close + GC | 603 MB / 14 MB | 603–616 MB / 13 MB |

Isolated hub on the PC (this branch's code, the same copy, port 8772, nothing connected but the simulator the page starts;
6SZ6's day set was removed first — the hub's own job rebuilt it 60 s after the start, 3.4 s, one `server.log` line):
`run.mjs --suite platform --day 2026-10-23` **without a heap flag** (it re-ran itself with `--max-old-space-size=12288`):
**33 PASS, 3 FAIL, 4 SKIP** (`runtime\acceptance\day-keyframes\platform\platform-205631`). Replay open 1.3 s, **first seek 13.0 s**
(fix/full-day-replay: 183.6–186.5 s), next Go to 5.4 s; PL-REPLAY-CONTROLS, -SYNC (12 of 12 tapes equal the recording),
SEEK-SUPERSEDE, -PACING, sessions, scanner, correlation, workspace, … PASS. FAILs, none from replay: PL-JOURNAL-EXPORT (a
journal "Review" click times out, as in the previous run), PL-DAY-COVERAGE (the copy holds no 2026-10-22 folder, as before),
PL-POPOUT-SIZE (headed pop-out 9 px shorter after a refresh, 828 vs 837 px — window chrome on the desk's screen; no UI change
here). SKIPs as before. Hub over the whole suite: **no event-loop stall over 1 s and no "over budget" line**; its post-GC warning
lines peaked at **1,844 MB** heap (≤ 2 GB; previous suite run 1.92 GB) with **RSS 3,020 MB** (previous 3.96 GB) — see Limits.
Second suite run with the hub's metrics sampled every second (`platform-212226`, `samples2.ndjson`): the same 33 / 3 / 4, first
seek **11.9 s**, next Go to 4.7 s; hub peaks **RSS 2,925 MB, post-GC heap 1,740 MB**, the highest RSS during PL-REPLAY-PACING /
PL-SEEK-SUPERSEDE (one replay of 12 full-day markets, heap 1.2–1.7 GB, external buffers ~0.8 GB — not seek workers); one stall
over 1 s: the simulator's connect burst at the start (1,113 ms, 302 k history lines, as noted in fix/full-day-replay), none from replay.
The page logged "Cannot access 're' before initialization" ×6, as in the previous suite run and the main desk's runs
(pre-existing, not this batch).

## Proof that results are the same
- **Desk, real day:** `ref-1` (base 83c99f5, cold seek from the range start) and `dk-6` (fresh day sets, cold seek from the
  16:30Z day keyframe) at 11:58 CT: **all 12 `stateDigest()+metaDigest()` hashes equal** and the position equal (347,461,703
  lines, per-instrument counts, clock, next grid time, seed) (`runtime\acceptance\day-keyframes\compare.mjs ref-1.json dk-6.json`).
- **Tests** (`tests/desk-day-keyframes.test.mjs`, 9, new; expected values from replays without any keyframe):
  every day keyframe's market equals a desk-thread replay from the range start at its time — for a replay of both instruments
  (ES's earlier seed, proven for NQ) and of NQ alone; a cold seek served from a day keyframe on the desk thread and in workers
  reaches the same digests, line counts, seed and next grid time, judged `day-keyframe` (60 s); an unproven seed is not used
  (fallback, same state) while the set still serves its own seed; the job ends its worker at a seek, holds while paused (no
  keyframe written), resumes after its last keyframe (fewer lines than an uninterrupted build) to the same states and positions
  as an uninterrupted build, read identities verified, desk event loop never waited 100 ms, worker slices < 100 ms on the
  fixture; retention (newest 3 complete days; the oldest leaves when a day completes; other-engine folders removed; thinning
  keeps day keyframes, then the day goes whole); the memory-sized pool (6 / fewer / 1 by RSS, one worker under a 2.9 GB RSS:
  same digests); the harness re-spawn arguments; spacing rules; the anchor state hash (equal across number representations,
  different on any value, order, Map/Set order, type, extra key or sharing).
- `scripts/bench/replay-digests.mjs`: not affected — no engine code changed (lock test passes with v16 unchanged).

## Tests and checks
- `npx tsc --noEmit -p .` clean, `npm run -s build` clean. Full `npm test`: **1,410 tests, 1,398 pass, 12 fail — exactly the
  known guarded set (S02×2, S03×2, H08×2, M06, M07×2, A05×3)**. Replay suites re-run (103/103), `desk-day-keyframes` 9/9 after
  the last change.

## Limits and open items
- **Today's recording** gets its day set only after the UTC day ends (19:15 CT); a cold seek of today's replay during the day
  (and before the job has built the day) is still from the range start (174–200 s on a day like 2026-10-23). Only the Replay
  panel's whole-day range benefits; a custom range is unchanged.
- A replay whose instruments include one whose set does not prove the replay's seed (or an instrument with no live print in
  the day) falls back to its earlier path for the whole replay (all instruments must share a keyframe time).
- The worker's longest slice between looks at its control word is one full-day keyframe encode (MNQZ6 857 ms, ESZ6 515 ms) —
  in the worker thread, not the hub's event loop; a pause can take that long to land (a seek ends the worker at once).
- **RSS over the whole platform suite on the isolated hub: 3,020 MB once in run 1 (20 MB over 3 GB), 2,925 MB in run 2**, with
  post-GC heaps of 1.84 / 1.74 GB: a replay's 12 full-day markets plus the windows' snapshots and buffers (heap 1.2–1.7 GB,
  external ~0.8 GB), not seek workers; the bench's seeks peak at 2.45–2.48 GB. A worker pool cannot go below one worker, so a
  seek started with the hub already near 3 GB can still pass it. The simulator's connect burst (1.1 s) is unchanged.
- The worker memory model (64 MB + 3.5 B/line) is from the desk's figures for this day; the pool chose 1 worker for the
  forward seek at 2.0 GB RSS (5 s, within budget). RSS figures are the one bench process for both replays, as before.
- Building a day takes ~13 min of one core (≤ 50 % of a core, so ~26 min, while a source is connected); the first desk start
  after install builds the newest 3 days (~40 min).

## Desk checklist (PM)
1. Merge, install, restart the desk. After ~1 min `server.log` shows `day keyframes <day> rithmic <KEY>: …` lines for the newest
   3 complete days (≈ 13 min per full day; status `dayKeyframes.state` idle when done). `runtime\live-store-derived\<day>\…\day.json`.
2. `node scripts\acceptance\run.mjs --suite platform --channel chrome --day 2026-10-23` (no heap flag needed): first seek
   ≈ 10–12 s (was ≈ 3 min), `Select-String runtime\desk\server.log -Pattern 'stalled|over budget'` → none from the seeks.
3. Headless on the copy: `node --max-old-space-size=2560 --expose-gc scripts\bench\full-day-seek.mjs runtime\acceptance\fullday-replay\rt
   --day 2026-10-23 --schwab-hours --day-keyframes --json out.json` (add `--root <checkout>` / `--digests` to compare builds).
