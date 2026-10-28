# Wave 2 readiness and STATUS cleanup — October 28, 2026 (`docs/wave2-status`, PR #98, docs only)

**Outcome.** A fresh readiness check at 16:36 CT on October 28 against the installed desk (b6e9b16) with the corrected acceptance harness (PR #97, head 55fa6f4) run from its worktree, nothing installed: the desk is healthy, but **browser acceptance is held** (Codex computer-use running — the corrected guard refused the start) and **every live Rithmic check waits** (Rithmic forced logout at 16:24 CT). The October 28 endurance window passed unused. STATUS corrected in place; no PROJECT row state or count changed (154 of 220 stays). Evidence folder on the desk PC: `runtime\claude-evidence\wave2-readiness-20261028\`.

| | SHA |
|---|---|
| Installed desk (live checkout `C:\Users\doubl\Projects\TradeDesk`, HEAD, clean, on `main`) | b6e9b16e1fd1ed9241c159ec854f6eac070e028e |
| GitHub `main` | dfc6ad735852c29d29890cc6abb8a0135ff975e9 (merge of PR #97, 2026-10-28T03:14:49Z = 22:14:49 CT October 27) |
| PR #97 reviewed head = harness worktree `.claude\worktrees\env-guard` HEAD (clean; `git diff --stat 55fa6f4 dfc6ad7` is empty: same tree) | 55fa6f40cb928793fb8e155f47a002b97d772c46 |

## Readiness check (October 28, 16:36 CT; current observations, not the October 27 checkpoint)

Read-only: the observability and metrics endpoints, `runtime\desk\server.log` and `launcher.log`, the recording store, `Get-Process`, the OS memory counters, the Task Scheduler, the reflog. Nothing was pulled, built, started, stopped or copied into the live checkout.

| Item | Observed | Verdict |
|---|---|---|
| Installed checkout | HEAD b6e9b16 = STATUS's installed build; `git status` clean; `main` | PASS |
| Desk process | supervisor pid 6452, hub pid 27812 since 20:42:58 CT October 27 (uptime 71,743 s), 0 restarts; PC booted 20:03:13 CT October 27, no reboot since | PASS |
| Hub | heap 821 MB (post-GC peak 1,100 MB; budget 2,048 MB), RSS 1,321 MB (budget 3,072 MB), event-loop p99 32 ms, 0 stalls ≥ 1 s, `server.err.log` empty; window "main" heap 180 MB (peak 249 MB over 19.5 h; budget 1,024 MB) | PASS |
| Recorder | enabled, 254,385,226 lines, 0 failures, 0 recovered; 18 markets; last CME records 16:00:00 CT (ESZ6 segment 20: 2,408,337 lines, no gaps, not damaged) | PASS |
| Schwab | connected (login-complete, schwab-stream) | PASS |
| Rithmic | **error — forced logout**: `server.log` written 16:24:00 CT ("rithmic stopped — forced logout (reason forced-logout, cleanup-incomplete)", "rithmic error — forced logout (exit code 5)"); no bridge process. R|Trader Pro started 16:23:49 CT, a second instance 16:27:29 (not by Claude); Kevin wrote at 16:30 CT that he cannot start the feed now. Exit 5 is not retried by the desk (LIVE_PROTOCOL bridge supervision). No live lines lost yet: the halt 16:00–17:00 CT; from 17:00 CT nothing is recorded until Rithmic is connected again | **HOLD** for every live Rithmic check |
| Competing jobs | no acceptance, endurance, benchmark or install process (the `node.exe` list holds the desk pair, this session's tools and Codex runtimes only); no TradeDesk one-time task exists in the Task Scheduler (`tradedesk-wave1-install-20261028`, `tradedesk-mon-endurance-20261026`: "cannot find the file"); the nine `\TradeDesk\` tasks from early October are disabled | PASS |
| Memory | commit 25.5 of 44.7 GB (57.1 %), 12.3 GB free physical; largest foreign process thinkorswim 1.8 GB | PASS |
| Environment guard (corrected, 55fa6f4) | `judgeEnvironment(systemMemory(), { phase: 'start' })` → **ok: false — "codex-computer-use-swift.exe (23048) is running (kept closed during acceptance runs)"**; phase `run` → ok: true. Denied list: `codex-computer-use-swift.exe 23048` | **HOLD** for every browser run |
| Codex computer-use | `codex-computer-use-swift.exe` pid 23048 since 20:04:55 CT October 27 (62 MB), with `codex.exe` 26292 / 27992 and `codex-code-mode-host` | **present** |
| Test windows | not checkable from a session; Kevin's item for the run day | — |
| ESH7 recording | started 22:16:05 CT October 27 (`wave2-esh7-20261027`, PASS); on the watch list (`settings.json`); segments 03–21 of the 2026-10-28 UTC day, last record 15:59:59.7 CT | continuing |

**Eligible Wave 2 checks now:** none. Replay looks (round 9) and any-session checks need a browser → held by Codex. Platform-live any-session rows, live DOM / tape, live budgets, Rithmic history, the ZN DOM and the restart check need Rithmic → held by the forced logout. Full-session endurance needs the next complete RTH window → Thursday October 29, 08:30–15:00 CT, and both prerequisites. Nothing partial or out-of-window was run or counted. The HGZ6 (October 27 21:24 CT) and ESH7 (October 27 22:16 CT) evidence stands and was not repeated.

<a id="harness"></a>
## Running the corrected harness against the installed desk (until the next install)

The worktree `C:\Users\doubl\Projects\TradeDesk\.claude\worktrees\env-guard` holds 55fa6f4 (verify: `git -C <worktree> rev-parse HEAD`; `git -C <worktree> status --short` empty). Its `node_modules` is a symlink to the live checkout's (read-only use; `playwright-core` is there). **Nothing is copied into the live checkout.** Every entry point resolves its defaults against *its own* repo folder, so run from the worktree with an explicit working directory and pass every path of the running desk; the silent wrong defaults are the worktree's nonexistent `runtime\live-store` (no recording → "No recording for <day>"), `runtime\desk\server.log` (the sampler would count 0 stall lines, without an error) and `runtime\acceptance` (reports in the wrong place).

| Entry point | Options that must be explicit | Defaults otherwise |
|---|---|---|
| `run.mjs` (core checks, `--suite charts,flow,studies,looks`, `--print-expected`) | `--url http://127.0.0.1:8740 --store C:\Users\doubl\Projects\TradeDesk\runtime\live-store --out C:\Users\doubl\Projects\TradeDesk\runtime\acceptance\<YYYY-MM-DD>` | url 127.0.0.1:8740; store and out under the worktree |
| `run.mjs --suite platform`, `platform-live`, `platform-final` | the same `--url --store --out`; `--desk-runtime` defaults to the store's parent (right once `--store` is given) | the same |
| `budgets.mjs --phase live` (15-minute live budgets, `--minutes 15`) | `--url --runtime C:\Users\doubl\Projects\TradeDesk\runtime --out ...\runtime\acceptance\<date>`; `--server-log` derives from `--runtime` | runtime, server log and out under the worktree |
| `budgets.mjs --phase seeks / set-aside / reopen` | the same plus `--state C:\Users\doubl\Projects\TradeDesk\runtime\acceptance\reopen-state.json` | state under the worktree |
| `endurance.mjs` (6.5 h) | `--url --server-log C:\Users\doubl\Projects\TradeDesk\runtime\desk\server.log --store ...\runtime\live-store --out ...\runtime\acceptance\<date>` (`--store` is recorded in the start line and used by the summary's receive-time lookup) | server log, store and out under the worktree |
| `endurance.mjs summary <ndjson>` | `--store` if the start line has none | the start line's store |

Example (looks round 9, once Codex is closed), run with the worktree as the working directory:

```
node scripts\acceptance\run.mjs --channel chrome --suite looks --url http://127.0.0.1:8740 --store C:\Users\doubl\Projects\TradeDesk\runtime\live-store --out C:\Users\doubl\Projects\TradeDesk\runtime\acceptance\2026-10-29
```

Each report's folder gets a `README` line with both SHAs (harness 55fa6f4, installed b6e9b16); STATUS records the pair with the result. The guard check alone, without a browser: `node <scratch>\env-judge.mjs` importing `file:///…/env-guard/scripts/acceptance/lib/environment.mjs` (copy in the evidence folder, `env-judge.mjs.txt`).

## Changes (docs only)

- `STATUS.md`, current section, in place: heading October 28; GitHub `main` dfc6ad7 (PR #97, 22:14 CT) distinguished from the installed b6e9b16; the verification line of October 28; a Desk state bullet for October 28; the October 27 events "PR #97 merged" and "start recording ESH7: done, PASS"; Wave 2 list — looks round 9 still needs Codex closed, the harness item done (merged, used from the worktree), ESH7 done; Blocked — the October 28 window passed unused, next window Thursday October 29, nothing armed (no task exists), the corrected harness from the worktree; Needs Kevin — October 29 instead of October 28, and the Rithmic logout; Where things are — the Wave 2 harness location; a development-log bullet. Counts and PROJECT rows unchanged.
- This handoff.

## Checks actually run

- `gh pr view 97`: MERGED, mergeCommit dfc6ad73…, headRefOid 55fa6f40…, mergedAt 2026-10-28T03:14:49Z; `git log -1 dfc6ad7` parents f95af6b + 55fa6f4; `git diff --stat 55fa6f4 dfc6ad7` empty.
- The readiness table above (all read-only).
- The corrected guard's judgement (output `env-judge-55fa6f4.json` in the evidence folder).
- No desk check, no browser run, no test suite: a docs change (CI runs the suite on the PR head).

## Limits

- Window visibility and "uncovered" cannot be checked from a session.
- The cause of the forced logout is inferred from timing (R|Trader Pro start 16:23:49, logout 16:24:00); the bridge's own log was not opened.
- Whether Rithmic reconnects later today is not known; the recording from 17:00 CT depends on it.

## Desk checklist (Kevin)

- Close Codex computer-use before 08:10 CT on Thursday October 29 if the endurance run is to go, and say so; keep the four test windows visible.
- Get R|Trader Pro logged in (Allow Plug-ins) and the desk's Rithmic source connected again; until then Globex is not recorded.

## Next

With Codex closed and Rithmic connected: looks round 9 on the installed build (replay, any session) with its independent review; then the any-session platform-live rows; endurance in the next full RTH window; the RTH checks after it.
