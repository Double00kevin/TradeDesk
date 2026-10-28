# Readiness check before browser and live runs — October 28, 2026 (`feat/acceptance-readiness`, PR #99; harness only, no desk change)

**Visible outcome.** One read-only command, `scripts/acceptance/readiness.mjs`, gathers the prerequisites of a Wave 2 run and says **GO** or **HOLD** with the reasons, writing `readiness.json` + `readiness.md` that name both the installed desk's commit and the harness's commit. It makes the independent prerequisite check that Kevin asked for before looks and every other browser run (the automatic guard covers only budgets and endurance) repeatable and evidence-producing. Nothing is started, stopped, installed or copied; the desk is only read.

**What it checks.**
- The run-environment guard's start judgement (`lib/environment.mjs`, PR #85 / #97): denied programs by prefix (`codex-computer-use`), commit charge, free physical memory, one foreign process over half the limit.
- The running desk through `GET /api/desk/observability`: the Rithmic and Schwab source states, recorder enabled / failures, hub stalls in the last window, memory pressure, markets and open desk windows.
- Competing jobs (Windows): other `node.exe` processes whose command line is under `scripts\acceptance\` or `scripts\bench\`, and `tradedesk-*` scheduled tasks that are Ready, Running or Queued (Disabled ones are reported, not held).
- `--needs browser,rithmic`: *browser* means the environment judgement must pass; *rithmic* means the Rithmic source must be connected. A replay looks run needs `browser` only, so a Rithmic outage is then a note, not a hold. Facts that cannot be gathered **hold** the run (exit 2): the check never fails open.
- Exit codes: 0 GO, 1 HOLD, 2 facts not gathered. `--out <parent>` or `--write` saves the report under `<parent>\readiness-<HHMMSS>\` or `runtime\acceptance\<date>\readiness-<HHMMSS>\`; `--desk <live checkout>` records the installed commit beside the harness commit.

```powershell
# from the harness checkout (a worktree until the next install), against the running desk
node scripts\acceptance\readiness.mjs --url http://127.0.0.1:8740 --needs browser --desk C:\Users\doubl\Projects\TradeDesk --out C:\Users\doubl\Projects\TradeDesk\runtime\acceptance\<date>
```

**Changes.** `scripts/acceptance/readiness.mjs` (new; `judgeReadiness`, `parseJobsProbe`, `probeDesk`, `probeJobs`, `gitHead`, `readinessMarkdown`); `tests/acceptance-readiness.test.mjs` (new, 11 tests); RUNBOOK's final-acceptance block gains step 0; STATUS Wave 2 list and development log. No desk, engine or UI file.

**Checks actually run (worktree `.claude\worktrees\readiness`, desk PC, read-only against the running desk).**
- `node --test tests/acceptance-readiness.test.mjs`: 11/11 — GO on a healthy fixture; a failed or incomplete memory probe holds a run that needs no browser too, only a measured limit becomes its note (Codex review of 1b26ec1); a typo, an empty or a bare `--needs` is refused (exit 2) and a snapshot without recorder figures holds (both from the independent review of 315f3ac); the October 28 facts (Codex `-swift` helper → HOLD for browser with the guard's reason; Rithmic forced logout → HOLD for a live run, a note for a replay run); a run needing no browser is told about a denied program and an 89.5 % commit but not held; another harness process, an enabled `tradedesk-*` task, recorder failures and hub pressure each hold, a Disabled task does not; ungathered facts hold; the jobs-probe parser (single objects, own pid left out); the report text (GO / HOLD, both commits, denied programs, reasons). Expected verdicts were stated from the operating policy before the code was run.
- `node --test tests/acceptance-fullday.test.mjs` (includes the call-spread guard over `scripts/acceptance`): 7/7. `npm run typecheck`: 0.
- Real runs against the installed desk b6e9b16 (hub pid 27812) at 17:10 CT: `--needs browser,rithmic` → **HOLD**, reasons "codex-computer-use-swift.exe (18520) is running (kept closed during acceptance runs)" and "rithmic error — forced-logout"; commit 58.8 %, 12.5 GB free; recorder 254,404,001 lines, 0 failures; 0 harness processes, no `tradedesk-*` task; exit 1. `--needs browser` → HOLD on Codex alone, exit 1. `--url http://127.0.0.1:1` → "desk not readable: fetch failed", exit 2. Report saved: `runtime\claude-evidence\wave2-readiness-20261028\readiness-171033\` (desk PC).

**Limits.** Process and task probes are Windows-only (elsewhere a note, and no hold from them). Test-window visibility and "uncovered" are not checkable from a session. A harness process is recognised by its command line only (`scripts\acceptance\` or `scripts\bench\`); a bench started from another folder would be missed. The check reads one moment: run it right before the run, not minutes earlier.

**Desk checklist.** None (harness only). Browser acceptance stays held while Codex computer-use is open; live checks while Rithmic is logged out.
