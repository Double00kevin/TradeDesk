# fix/env-guard-deny-prefix — the run-environment guard denies Codex computer-use by name prefix (Wave 2 harness item; harness only, no desk change)

`scripts/acceptance/lib/environment.mjs` and `tests/acceptance-endurance-guards.test.mjs`. Low-risk: the acceptance harness's environment guard (PR #85), used by `endurance.mjs` and `budgets.mjs` before a run starts and once a minute during it. No desk, engine, study or replay code.

## Problem (found October 27 by the independent review of PR #96)
Kevin's rule (October 26): Codex computer-use stays closed during TradeDesk acceptance runs, after `codex-computer-use.exe` exhausted the Windows commit limit twice and killed the October 26 endurance run. PR #85's guard refuses a start while a denied program runs, but its deny list held the exact name `codex-computer-use.exe`, matched with `-contains` in the PowerShell probe and `includes` in `deniedRunning()`. On October 27 the helper ran as **`codex-computer-use-swift.exe`** (pid 23048, about 44 MB): the real probe on the desk PC at 21:50 CT returned `denied: []` and `judgeEnvironment(…, { phase: 'start' })` said `ok: true` — a run would have started with the program open, and the commit threshold (85 %) was no help at 46 %.

## Rule (TradeDesk's own)
`ENV_LIMITS.deny` holds lower-case **process-name prefixes** (`codex-computer-use`); a process is denied when its name, lower-cased, starts with one of them (`isDenied(name)`), both in the PowerShell probe (`$n.StartsWith($_)`) and in `deniedRunning()`, which also checks the top-commit list. An empty prefix denies nothing; `codex.exe` and a lookalike such as `my-codex-computer-use.exe` are not denied (the rule names the computer-use helper, not every Codex process). The `phase: 'run'` judgement is unchanged: during a run only sizes count.

## Changes
- `environment.mjs`: `deny: ['codex-computer-use']`; the probe's `denied` filter matches by prefix; new exported `isDenied(name, limits)`; `deniedRunning()` uses it; header comment.
- `tests/acceptance-endurance-guards.test.mjs`: the existing denied test asserts through `isDenied`; a new test — the `-swift` helper refuses the start by prefix with the exact reason text, `codex.exe` and the lookalike do not, case-insensitive, the top list checked by the same rule, an empty prefix denies nothing, the list is exactly `['codex-computer-use']`.

## Checks actually run (desk PC, worktree; no desk, provider, browser or acceptance run)
- `node --test tests/acceptance-endurance-guards.test.mjs`: **12 / 12 pass** (11 before + the new one).
- `node --test tests/acceptance-fullday.test.mjs` (the `scripts/acceptance` spread guard): 7 / 7 pass.
- **The real Windows probe on the desk PC with the helper running** (`systemMemory()` from the branch, October 27 about 21:52 CT): `denied: [[23048, "codex-computer-use-swift.exe"]]`; `judgeEnvironment` start → `ok: false`, reason `codex-computer-use-swift.exe (23048) is running (kept closed during acceptance runs)`; run → `ok: true`; commit 46.1 %, free physical 16.7 GB. The same call on the unmodified code minutes earlier: `denied: []`, start `ok: true` (the defect).
- Full `npm test`, typecheck and build run on GitHub CI for the PR.

## Limits
- The guard still only refuses the **start**; a program opened during a run is caught by its size alone (unchanged, by design — a running measurement is not aborted for a small foreign process).
- The prefix is the one name family seen (October 25–27). Another helper name would need adding; the rule is a prefix, not a pattern.

## Desk checklist
- None (harness only). The next endurance or live-budgets start with Codex open must print the refusal above and not start.
