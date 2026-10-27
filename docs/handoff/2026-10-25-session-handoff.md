# Session handoff — October 25, 2026 (Cowork → Claude Code)

Kevin is moving TradeDesk from a Claude Cowork session to Claude Code on his Windows app. This file is the bridge: the
state at handoff, what to do next, and how this work has been run. The current summary is the top of
[STATUS](../../STATUS.md); per-row acceptance is in [PROJECT](../../PROJECT.md) and
[the acceptance status](2026-10-24-acceptance-status.md); each change has its own handoff in this folder.

> **Dated, October 26:** the "State at handoff", "Next steps" and "Scheduled live work" sections are historical (the
> Sunday checks and the Monday endurance task ran; see STATUS). The procedures below stay current. The standing
> "Decisions made in this session" bullet about committing, merging and restarting without asking is superseded by the
> [operating policy](../../AGENTS.md#operating-policy) (October 25); the product direction is in
> [PROJECT](../../PROJECT.md#product-vision) and [DECISIONS](../../DECISIONS.md#oct26-product-direction) (October 26).

## State at handoff (Sunday October 25, 11:15 CT)

- **Code on `main`: `535632c`** (PR #81). Installed on the desk, which is **running** (`TradeDesk.cmd status` →
  "Running at http://127.0.0.1:8740"), replay engine v18. Rithmic connected (R|Trader Pro logged in by Kevin).
  Schwab connected, but its 7-day login **expires within a day** (see "Needs Kevin").
- **Accepted on the desk: 154 of 220** (features 49/88, E records 17/28, additional capabilities 5/16, study inventory
  83/88). Remaining 66: 28 need live Rithmic, 22 Schwab during market hours, 12 Kevin, 11 other (a row can be in
  more than one group). Recount method below.
- **Nothing is running** besides the desk itself: no harness run, no test run, no background agent.
- **Unfinished: looks round 8 is captured but not reviewed.** It confirms PRs #80/#81 (round-6/7 legibility fixes,
  E20 cell styles, harness framing):
  - 2026-10-23 replay: `runtime\acceptance\2026-10-24\run-235003` (looks.md + screens), 19 LOOK, 0 setup failures
  - 2026-10-12 replay: `runtime\acceptance\2026-10-25\run-003435`, 19 LOOK, 0 setup failures
  Next step: an independent review of each (brief below), then fix anything real and update the docs.

## Next steps, in order

1. **Review looks round 8** (both folders above) with a fresh reviewer that has not seen the code (brief below).
   Previous round (7) verdicts: every number agreed with the harness; the failures were drawing (E08 glyph hidden by
   another glyph's plate; E20 provisional Normal = warming grey) and the E20 wording — all fixed in PR #81.
   Round-8 attention: E08 11:40 bar (▲ and ▼ both visible), E20 cells current / provisional (hollow, class colour) /
   warming / no-data hatched, crosshair/linked price tags vs last-price tag and countdown, unclipped axis captions,
   Confluence label beside its band + members in hover, ua-tracker full level lists, E20 table every strip minute +
   hover shots, dom-important prior level framed, E10 held/broken shot, annotations count line.
2. **Sunday 17:20 CT (Globex open): live checks** — see "Scheduled live work".
3. **Monday 08:10 CT: 6.5 h endurance** from before the 08:30 open, then the RTH live checks and the Schwab rows.
4. Kevin-only items when he has time (below), one at a time.

## Scheduled live work (these were scheduled tasks bound to the Cowork session)

They fire into the old Cowork conversation, not into Claude Code. Kevin decides whether to keep or turn them off; if
off, run them from Claude Code at the times below.

- **Sunday 17:20 CT** — check the desk is Running and live (R|Trader Pro connected, recording growing; never log in or
  touch providers), then on the desk, detached: `node scripts\acceptance\run.mjs --suite platform-live --channel chrome`
  and `node scripts\acceptance\budgets.mjs --phase live --channel chrome --minutes 15` (12 instruments / 6 charts /
  3 child windows; data latency judged from hub receive). Record results; fix failures. RTH-only steps wait for Monday.
- **Monday 08:10 CT** — check the desk is Running and live, then start
  `node scripts\acceptance\endurance.mjs --channel chrome --hours 6.5` detached, logging to
  `runtime\claude-evidence\endurance-20261026.log`. Tell Kevin the test windows must stay visible (not minimized or fully
  covered) for at least half the run, until about 14:45 CT; the judge excludes throttled minutes. Check hourly; report
  END-RUN / END-LOSS and the budgets. Also during RTH: platform-live RTH checks (PLL-WATCHLIST, PLL-SCANNER, PLL-ADD),
  live DOM / tape steps, live alert (F15.04), Schwab gamma rows (group 2 of the acceptance status).

## Needs Kevin

- **Schwab login before Monday's open:** in PowerShell, `cd C:\Users\doubl\Projects\TradeDesk` then
  `.\TradeDesk.cmd schwab-login` (browser login → paste the whole 127.0.0.1:8182 address back; hidden input).
  Until then every desk start asks "Log in to Schwab now? [Y/n]"; a start launched by Claude answers `n` (skip — no
  login is performed; the current session keeps working until it expires).
- Keep R|Trader Pro logged in (Allow Plug-ins) for the Sunday and Monday live work.
- Monday: keep the desk windows visible for at least half of the endurance run.
- The rest (unchanged): his R|Trader Pro execution CSV (F16.01–F16.05), hear the alert chime (F08.08), Narrator
  (F02), a pop-out on his monitors and the second monitor (F19.05, F19.08), a backup folder, CME options entitlement,
  F03 lightweight-charts 5.2.1 decision, DeepGamma catalog closeout approval, allow cmegroup.com in the built-in
  browser to confirm the 41 CME holiday rows (F18.01).

## Decisions made in this session (Kevin)

- **E20 regime across feed gaps — approved A1 + B1 with clarifications (October 24):** a gap or session start clears
  the *current* regime until a fresh 2-minute confirmation; the last confirmed regime is kept as labelled history;
  expected closures show MARKET CLOSED from the existing calendar (unchanged); replay freshness uses the replay's data
  clock, never elapsed real time (a paused replay never goes STALE); C7's 5 s gap rule kept (measure on Monday's live
  session how often the regime goes unknown before changing it). Implemented in PR #78 (td-regime v2), wording
  aligned in PR #81 (strip cells = regime in force; class in the hover). Design doc:
  https://claude.ai/artifact/XPJdz2pXH2EGc979GohsHt
- Standing: build to 100% of the Complete scope without stopping for approvals; Claude may commit, push, merge to
  `main` and stop/restart the desk (CLAUDE.md). Never live orders; never credential, login or provider actions.
- After each docs update Kevin wants the **merge commit hash on `main`** (verified on GitHub) so he can refresh his
  ChatGPT TradeDesk Project Hub from that exact version.

## How the work has been run (procedures that worked)

**Install a merged change on the desk** (PowerShell, in the repo; restarting the desk is approved):
```powershell
cmd /c "TradeDesk.cmd stop"
git pull --ff-only
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'cmd.exe /c "echo n| TradeDesk.cmd"'; CurrentDirectory = 'C:\Users\doubl\Projects\TradeDesk' }
# wait until the status line starts with "Running at" (not -match 'Running': it also matches "Not running")
do { Start-Sleep 5; $s = cmd /c "TradeDesk.cmd status" 2>&1 | Select-Object -First 1 } until ($s -like 'Running at*')
```
The start is detached (WMI) so it survives the calling shell; `echo n|` answers the Schwab prompt with "skip". The UI
rebuilds on start when `src/` changed.

**Looks (screenshot) runs** — one day at a time, the desk running, never a second hub against `runtime\live-store`:
```powershell
cmd /c "node scripts\acceptance\run.mjs --channel chrome --suite looks --day 2026-10-23 > runtime\claude-evidence\looks-rN-1023.log 2>&1"
cmd /c "node scripts\acceptance\run.mjs --channel chrome --suite looks --day 2026-10-12 > runtime\claude-evidence\looks-rN-1012.log 2>&1"
```
About 50 min for 10-23 (whole-day scans of 12 instruments) and 15–20 min for 10-12. Output: `looks.md` + `screens\`
in a new `runtime\acceptance\<date>\run-HHMMSS`. Other suites: `--suite charts,flow,studies,platform` (`--day`),
`budgets.mjs --phase seeks|set-aside|reopen|live`, `endurance.mjs`. run.mjs re-spawns itself with a 12 GB heap.

**Independent review of a looks run** — a fresh agent that hasn't seen the code, given only the run folder and the
docs; brief used (adapt the attention list):
> You are an independent reviewer of acceptance screenshots for TradeDesk. Judge only what the pictures and written
> expectations show. Inputs: `<run folder>\looks.md` (each entry: view, "Look for", "Numbers (harness)"; status LOOK —
> you decide PASS / FAIL / CANNOT-JUDGE) and its `screens\`; reference `docs/DEFINITIONS.md`, `docs/ACCEPTANCE.md`,
> `docs/STUDIES.md` on `main`. PASS only if everything "Look for" asks is visibly right AND every number you can read
> agrees with the harness (display rounding allowed); FAIL if something visible contradicts it or a required element
> is missing / unreadable; CANNOT-JUDGE if the picture cannot show it (say why). Quote values read and harness values.
> Separate desk defects from harness / view problems. Write a verdict table (Look id | PROJECT row(s) | Verdict |
> Evidence) plus "Real desk defects", "Harness or view problems", "Not settled".

Day limits that are expected CANNOT-JUDGE on 2026-10-12: F13.03 (no TD Reload band that day), E08 (30-min baseline
not full before the target; judged on 10-23), E18 (only 2 sweeps).

**Integration of a change**: branch from `origin/main`; `npm run typecheck`, `npm run build`, `npm test` (≈ 23 min).
Pass = only the 12 known guarded failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3); timing tests can flake under
load — re-run alone. Merge with a PR (merge commit), then install. Each change: a handoff in `docs/handoff/` and one
bullet at the top of STATUS's development log. A study value change bumps its version (OWN / FLOW / BOOK_STUDIES,
REGIME_MODEL); a replay-engine source change bumps REPLAY_ENGINE_VERSION (tests/desk-replay-engine-lock.test.mjs).

**Acceptance bookkeeping**: a row is accepted when its checks PASS on the desk on a current build and its look (if
any) PASSes an independent review; note it in the PROJECT row as "**Accepted on the desk October NN** (<check ids>
PASS, <report folder>; look <id> PASS, <looks run>)". Recount after each update: the number of
`**Accepted on the desk October` notes in PROJECT.md must equal the STATUS summary and the acceptance-status count,
and the acceptance status must list exactly the 220 − accepted rows (unique) by group.

**Evidence and helpers on the desk PC (not in git):** `runtime\claude-evidence\` holds the install / looks scripts
used (`install-looks-r*.ps1`, `looks-r8b.ps1`), their logs, `regime-live-state.mjs` (read-only check of the live TD
Regime display state through the acceptance hook) and its JSON output. Run reports: `runtime\acceptance\<date>\`.

## Open items not yet fixed (from the reviews; none disagrees with a number)

- E08 / Delta % labels can still sit on their own bar's body where no clear place exists within 48 px (documented
  fallback).
- Price axis: confirm the bid/ask notch when a tag is displaced (no screenshot showed it yet).
- Confluence: DEFINITIONS says the hover lists members — PR #81 adds members to the hover / Inspector; confirm on the
  round-8 pictures.
- E10: held / broken band styles were not in frame on either day; PR #81's harness adds a search and a second shot.
- TD ORP (F08.07 / E11) needs ≥ 20 sessions of minute history (live, group 1).
