# fix/endurance-guards — memory guard and dead-browser stop for the endurance run (Wave 1, V1 stability)

Harness only. No desk, engine, study or budget change.

## Why
On October 26 the endurance run failed at 09:18 CT:
- `codex-computer-use.exe`, a program outside TradeDesk, held about 99 GB of virtual memory against the PC's 82 GB commit limit (the same happened on October 25).
- Windows ran out of virtual memory. The hub crashed (the supervisor restarted it in 6 s) and the harness's Chrome renderers died.
- endurance.mjs then went on sampling the hub alone for 15 minutes as if the run were alive.

Evidence and timeline: `runtime\claude-evidence\endurance-20261026-crash\REPORT.md` on the desk PC. Kevin, October 26: Codex computer-use stays closed during acceptance runs; add a commit-usage guard to the harness.

## Changes
- **`scripts/acceptance/lib/environment.mjs` (new): probe.** `systemMemory()` reads the commit charge and limit, free and total physical memory, the 8 processes holding the most commit, and any "denied" program running.
  - **On Windows:** one PowerShell call (perf counters plus one `Get-Process` scan), about 0.4 s on the desk PC.
  - **On Linux:** `/proc/meminfo`.
  - It never throws; a failed probe returns `{ error }`.
- **`scripts/acceptance/lib/environment.mjs`: judge.** `judgeEnvironment()` is not ok when any of these hold:
  - commit over 85 % of the limit;
  - free physical memory under 2 GB;
  - one process outside the run holding over half the commit limit;
  - a failed probe, because an unmeasured machine is not healthy;
  - at the start only: a denied program running at any size (`codex-computer-use.exe`).

  These are harness thresholds; they never change a DEFINITIONS budget.
- **`scripts/acceptance/endurance.mjs`:**
  - **Before the browser launches:** the machine is judged. If it is unhealthy, the run is not started; it writes `{kind:"abort", reason:"INVALID-ENVIRONMENT"}` and exits with code 2.
  - **Window watching:** after the workload is drawn, each window's `crash` and `close`, and the browser's loss, are watched. Each sample also records `env` (the probe's figures).
  - **The run ends at once**, with `{kind:"abort", reason:"BROWSER-FAILED" | "INVALID-ENVIRONMENT", validUntilMs}`, on any of these:
    - a crash or close event;
    - a sample with fewer windows than at the start, a closed window, a metrics error or a dead-target heap read (`browserDeath()`);
    - an unhealthy machine.
  - **Summary:** `summarize()` leaves out samples after `validUntilMs`, sets `aborted`, and never reports an aborted run as acceptance or complete. `summary.md` heads it with "RUN ABORTED (…) — NOT ACCEPTANCE", and the process exits 1.
- **`scripts/acceptance/budgets.mjs --phase live`:** the same guard.
  - Before the browser launches: an unhealthy machine or a denied program means the run is not started (exit 2; the report says "NOT STARTED — INVALID-ENVIRONMENT — NOT ACCEPTANCE").
  - Each minute's sample records the probe's figures (`env`).
  - The run ends with `report.aborted` and `acceptance: false` on any failure, with the same rules as endurance. Samples from after the failure are not judged.
  - `browserDeath()` now lives in `lib/environment.mjs`; endurance.mjs re-exports it.
- **`tests/acceptance-endurance-guards.test.mjs` (new):** 9 tests (the 9th: the re-export is the shared rule):
  - probe parsing (Windows JSON, single-object lists, Linux meminfo);
  - the October 26 machine judged unhealthy, with reasons;
  - the denied program refusing the start by name while its size alone decides during the run;
  - own processes excluded; a failed probe is unhealthy;
  - a real `systemMemory()` on the machine running the test;
  - every `browserDeath` case;
  - an aborted summary that excludes later samples and is never acceptance.

## Checks actually run (desk PC, in a separate worktree; the live checkout untouched; no browser launched)
- `node --test tests/acceptance-endurance-guards.test.mjs tests/acceptance-harness.test.mjs`: 26 / 26 pass (9 guard tests, 17 harness tests).
- `node --check` on endurance.mjs and budgets.mjs: OK.
- The probe on the desk PC: 0.35–0.40 s per call, commit 26 %. A test deny list with a running program refused the start by name, as intended.

## Not run / limits
- **No live or browser run** (Kevin: no browser-heavy harness today). The crash and close listener wiring is exercised only by the pure `browserDeath` cases and the full-suite CI, not by a real renderer crash.
- **The 85 % / 2 GB / half-the-limit thresholds** are first values chosen from this failure (commit was 29 % in normal use and over 97 % at the failure). They can be tuned from data.

## Desk checklist (next endurance attempt)
1. No Codex computer-use helper is running (`codex-computer-use.exe`; since PR #97 any process whose name starts with `codex-computer-use`, such as `codex-computer-use-swift.exe`); the start line of `endurance.ndjson` holds `env` with commit under 85 %.
2. Each sample holds `env`.
3. A run that ends early has an `abort` line, and `summary.md` says "RUN ABORTED … NOT ACCEPTANCE".
