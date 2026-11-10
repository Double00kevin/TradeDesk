# Wave 1 installed on the desk — October 27, 2026, 20:42 CT (`docs/wave1-installed`, docs only)

Docs only: no code, harness, engine or row-state change. This file records the Wave 1 deployment from its evidence on the desk PC (`runtime\claude-evidence\wave1-install-20261028\`, `runtime\claude-evidence\wave1-reviews-20261027\`; not in git) and a read-only verification of the running desk afterwards, and reconciles [STATUS](../../STATUS.md#oct10-resume), [DECISIONS](../../DECISIONS.md#oct27-wave1-deployment) and the [PR #89 handoff](2026-10-27-fix-rithmic-service-error-scope.md) with it. A saved report is quoted as what it says; what Claude observed itself is marked as such.

## Visible outcome

- **Installed SHA: `b6e9b16e1fd1ed9241c159ec854f6eac070e028e`** on `main` (merge of PR #89, head ed3b3f3, into f6a47b1) — the approved candidate, exactly. It carries the whole Wave 1 batch: PR #89 Rithmic service-error scope (bridge + hub + browser; high-risk), #90 Confluence band hover, #91 crash measurement (docs), #92 looks harness E10 / E20, #93 window memory report, #94 acceptance bookkeeping script, #95 STATUS.
- **Decision (Kevin, October 27).** The bounded Wave 1 deployment approved in chat in the evening (the wave-level decision for PR #89); PR #89 merged under the gate at 18:57 CT pinned to ed3b3f3. At about 20:30 CT: install tonight instead of the scheduled October 28 16:05–16:55 CT window, accepting the extra live-recording interruption; all other safeguards kept.
- **Before the install, a power outage** (about 19:01 CT; unexpected shutdown, last heartbeat 19:01:44, boot 20:03:13 CT). Recording ran to the end (last futures records 19:01:51–19:02:01 CT; Schwab rows ended at 19:00:03 with the after-hours quotes). R|Trader Pro was back at 20:08:43 CT (not started by Claude). Recovery start at 20:13:51 CT on the unchanged checkout 28ee421 (operating policy: a restart to recover a desk that is not working; no pull; `echo n|` skipped the Schwab prompt): "Running at http://127.0.0.1:8740 (pid 13260)" at 20:13:57; connected 40 s later; recorder 0 failures, recovered 17 (every open hour-00 UTC segment "cut off at its end"; one torn MNQZ6 record dropped). **Not recorded: 19:02–20:13:56 CT**, 4,314–4,324 s per CME future (about 72 minutes of Globex); Schwab nothing lost (no quotes after 19:00 CT). Source: `merge-and-outage-20261027.md`, `outage-gap-20261027.txt`, `outage-recovery.log`, `launcher.log`.
- **Install, 20:42:44–20:42:58 CT** (`install-run.log`, `state.json`, `install.log`), by the guarded script `install-wave1.ps1` (sha256 A30E0150…), run interactively with Kevin's timing decision replacing the window gate:
  - precheck PASS: origin/main = b6e9b16; PR #89 MERGED as b6e9b16; live checkout main at 28ee421, clean; no acceptance / bench / endurance process; 218 Windows tasks read, none enabled touching TradeDesk; the three Claude tasks disabled (`claude-tasks-check.json`, 01:42:32 UTC); desk running, Rithmic connected, recorder 0 failures; R|Trader Pro running; free memory 16.4 GB, commit 19.9 of 44.7 GB; Codex 5 processes, 421 MB;
  - the bridge binaries copied to `runtime\rithmic-live\bin.before-wave1` (October 21 build);
  - 20:42:47.8 `TradeDesk.cmd stop` → 20:42:50.7 "TradeDesk stopped cleanly" (recorder closed; bridge exited code 0 after its unsubscribe / logout / shutdown calls returned; sim and schwab stopped; exit 0); 20:42:53 status "Not running.", no desk process left (stop verdict OK);
  - 20:42:53.3 `git merge --ff-only b6e9b16…` (the exact candidate): 28ee421..b6e9b16, 31 files, +1186 / −24; checkout b6e9b16 on main, clean (checkout verdict "candidate");
  - 20:42:53.4 detached start (`Win32_Process Create` returned 0, pid 30756); the launcher rebuilt the bridge (exe and Worker.dll dated 20:42:57) and the UI; 20:42:58.7 "Running at http://127.0.0.1:8740 (pid 27812)", Supervision on, 0 restarts;
  - **INSTALL RESULT: installed.**
- **Postcheck PASS, 20:44:25 CT (started 20:44:21)** (`postcheck-run.log`, `observability-after.json`): HEAD b6e9b16 on main = approved ("INSTALLED COMMIT MATCHES"); Rithmic connected (login-complete, direct-feed), Schwab connected; recorder enabled, 525,106 lines, 0 failures, 0 recovered; hub pid 27812, heap 52 MB, RSS 257 MB, no pressure, 0 stalls, 17 markets, 3 clients; window heap "main" 57 MB of 4,192 MB (the first PR #93 figure); desk processes supervisor 6452, hub 27812, bridge 34092 (exactly one); `server.log` 0 service-error and 0 error / fatal lines.
- **Recording interruption of the install** (`restart-gap.txt`): desk-down interval (stop issued → start issued) 5.6 s; per CME future, last record before → first record after **10.9–13.1 s** (ESZ6, MESZ6, MNQZ6, NQZ6 10.9 s; 6JZ6 13.1 s, the largest); Schwab: no quotes in the window (after hours), first records 20:42:59.3 on the resubscription — nothing lost.
- **Task disposition:** `tradedesk-wave1-install-20261028` (one-time, October 28 16:05 CT) was disabled before the install, its description marked "DISABLED … do not re-enable without Kevin"; the script would also hold on "already installed". `tradedesk-sun-live-checks-20261025` and `tradedesk-mon-endurance-20261026` are disabled (they ran). No enabled Windows scheduled task touches TradeDesk (9 legacy tasks under the `\TradeDesk\` task folder, all disabled).
- **Rollback (not needed):** target 28ee421 by a revert PR plus the same procedure; the bridge copy in `bin.before-wave1`.

## Claude's own verification afterwards (read-only, October 27, 21:15–21:16 CT)

- Live checkout: `HEAD` = `origin/main` = b6e9b16, branch main, working tree clean (only the untracked `.claude/` worktree folder); reflog "merge b6e9b16…: Fast-forward" at 20:42:53.
- `TradeDesk.cmd status`: "Running at http://127.0.0.1:8740 (pid 27812) | Supervision: on (hub heap limit 2560 MB); 0 restart(s) in the last hour, 0 since this start."
- `GET /api/desk/observability` (read-only): uptime 1,986 s; Rithmic connected (login-complete, direct-feed), Schwab connected (schwab-stream), sim stopped; recorder enabled, 4,499,176 lines, 0 failures, 0 recovered; 17 markets, 3 clients; heap used 161 MB (budget 2,048 MB), RSS 298 MB, no pressure; event loop p99 33 ms, 0 stalls; windows: "main" used 85 MB, peak 88 MB, since 20:43:58; `server.err.log` empty; supervision on, no restart.
- `launcher.log` since 20:42:58: only status lines; no restart, no error.
- Processes: supervisor 6452, hub 27812, bridge 34092 (one). **Codex running**: `codex.exe` ×2, `codex-computer-use-swift.exe`, its node helpers (about 420 MB in all); free physical 15.8 GB, commit 20.3 of 44.7 GB. That is the standing endurance prerequisite not met (Kevin's October 26 decision: Codex closed during acceptance / endurance runs).
- Claude scheduled tasks (`list_scheduled_tasks`): all three disabled, no next run. Windows: no enabled task whose action mentions TradeDesk.
- GitHub: no open PR; `main` = b6e9b16; `tests/known-failures.json` lists 9 names.

## Independent reviews and CI behind the installed heads

Every final head has an independent review on that exact commit and a CI pass with the judge line "failed 9 (known 9, unexpected 0)" (`wave1-reviews-20261027\README.md`): #89 ed3b3f3 (agent ac4e0d4, full review of the final head, 0 blocking / 0 should-fix, 5 nits; A05 Windows passed on the one allowed retry after a runner race), #90 8c9f18c, #92 44da68b, #91 a89f9ca, #93 4ac53d8, #94 a4f67db (one allowed retry, a timing-sensitive live-memory comparison), #95 1a5361c. The install script itself: 68 offline checks passed, 11 of 11 guard removals caught by `mutate.mjs`, a fresh read-only reviewer in two passes (first pass on c7216a5: 0 blocking, 3 should-fix, fixed; then "ready to execute — 0 blocking, 0 should-fix" on a30e0150…).

## Wave 2 result on this build: the PR #89 live check (October 27, 21:23:44–21:24:05 CT) — PASS

Method: `COMEX:HGZ6` (outside the CME-only depth entitlement) added through the desk's own WebSocket contract (op `watch` → `addInstrument` → `subscribe`) from a dependency-free Node script, observed through the market snapshot, the read-only observability endpoint and `server.log`, then removed (op `remove` → unsubscribe; the watch list restored). No provider, login or account action; one job at a time. Evidence: `runtime\claude-evidence\wave2-hgz6-20261027\` on the desk PC (README, `hgz6-check.json`, `hgz6-check.log`, the script).

- Rithmic source before / during / +15 s / after: `connected` (login-complete, direct-feed) every time; no "degraded" line.
- The market's re-snapshot 0.15 s after the watch carried `sourceAlert` { market-data, "The subscription to this instrument has been aborted. Dependent network services and/or data were not available. (mrv error : 13)", code 13 } and `bookRefused` 13; book empty, MBO error; subscription state "subscribed" (what the bridge acknowledged, as designed).
- `server.log`: exactly two `[desk] rithmic COMEX:HGZ6 service-error (market-data)` lines (`get_order_book error : 13`, then the aborted subscription), one per change.
- The other instruments kept flowing: recorder lines 5,296,076 → 5,296,481 → 5,313,599 (15 s later) → 5,315,027; failures 0; stalls 0. Markets 17 → 18 → 17; clients 3 → 4 (the script) → back.
- Not looked at on screen: the Instrument stats "Provider message" row and the DOM footer "price book refused (rp 13)" render these same fields (tested offline in PR #89); a looks / browser check can add the picture.

This is the evidence for the Wave 1 desk item (a false source-health state, [V1 milestone](../../PROJECT.md#v1-milestone)); it changes no PROJECT row.

## Changes in this PR

- `STATUS.md`: the current section's `main` and live-checkout pointers (b6e9b16, installed 20:42 CT); a "Desk state, October 27" bullet (the merge, the outage and recovery, the install, the task disposition; Claude's 21:16 CT verification); the October 26 desk bullet relabelled as history; Wave 1 marked installed with the items still to be seen live; Wave 2 reworded for the installed build (the PR #89 HGZ6 check and looks round 9 added; any-session vs RTH checks named); the endurance block names the next window (Wednesday October 28 RTH) and its Codex prerequisite; "Needs Kevin" names the October 28 prerequisite; two development-log bullets (this install; PR #89, which had none).
- `DECISIONS.md`: the Wave 1 deployment decision (Kevin, October 27) at the top of the current section.
- `docs/handoff/2026-10-27-fix-rithmic-service-error-scope.md`: the install line states the install; the closing sentence corrected (the PR carried no STATUS bullet — reviewer ac4e0d4's nit 1).
- The Wave 2 HGZ6 result above, written into STATUS (Desk state, Wave 1, Wave 2, the log bullets) and the PR #89 handoff after the first review of this PR.
- **Not changed:** acceptance counts (154 of 220), PROJECT row states and notes (the install adds no PASS evidence for any row), the acceptance status, RUNBOOK.

## Checks actually run

- `node scripts/ci/check-doc-links.mjs origin/main` on the branch (relative links in the changed Markdown).
- `node --test tests/acceptance-status-script.test.mjs` (the real-documents consistency test: STATUS count = PROJECT notes; unchanged at 154).
- The read-only verification above and the HGZ6 live check (a WebSocket client and read-only GETs against the running desk; one instrument added and removed). No browser or acceptance-harness run; nothing installed, pulled or rebuilt.

## Limits

- The install report, the outage figures and the postcheck are saved reports written by the installing session; Claude verified the parts that leave traces in the repository and on the running desk (reflog, launcher.log, status, observability, processes, tasks) and quotes the rest as reported.
- Seen live on this build: the PR #89 instrument path (COMEX:HGZ6, PASS). Not yet: the PR #90 hover and the PR #92 E10 / E20 shots (looks round 9, which needs Codex closed like every browser acceptance run). The window-heap figures are two readings, not a session's measurement.
- The October 27 recording has two gaps: 19:02–20:13:56 CT (outage, about 72 minutes) and 10.9–13.1 s at 20:42 (install). 2026-10-27 is not a full-day recording.

## Desk checklist (Wave 2, one job at a time, on b6e9b16)

1. PR #89 live check — **done, PASS (above)**; optional later: the Instrument stats / DOM wording on screen.
2. Looks round 9 (2026-10-23 and 2026-10-12 replays) with an independent review: Confluence hover names the members (PR #90), E10 held-wall shot (PR #92), the enlarged E20 strip (PR #92).
3. Endurance on Wednesday October 28 RTH only with Codex closed and the test windows visible (nothing is armed: a one-time task once Kevin says Codex will be closed, otherwise from a session when the prerequisite holds); harness: the environment guard's deny list matched by prefix so `codex-computer-use-swift.exe` counts; then the RTH platform-live checks, live DOM / tape, the 15-minute live budgets, Rithmic history steps, the ZN DOM, the restart with R|Trader Pro staying connected, ESH7 recording.
