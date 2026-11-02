# November 2, 2026 — desk checklist, F20.07 wording, branch cleanup (`docs/desk-checklist-nov2`)

## Visible outcome

Nothing changes on the desk; this branch is documents plus one wording line in `scripts/acceptance/matrix.mjs`, the script that generates ACCEPTANCE. The install's five-item checklist passed on the live desk, three new findings are written down, Kevin's chart with prints and book is in the queue as row F20.07, and the merged working folders and local branches on this PC are gone.

## Desk checklist

Results and evidence are in the [findings file](2026-11-02-monday-findings.md), "Desk checklist" section: five of five PASS on 6fb1eff, run in the built-in browser pane at 13:52–13:55 CT. The pane was closed afterwards. Not exercised: the Disconnect button's ask-first step, which stays on its test.

## Findings added

Items 19–21 in the findings file. Item 19 (the desk's Alpaca prints falling short of Alpaca's minute bar in ordinary minutes) is the one that matters: it is a data gap, cause unknown, and the paid feed carries far more prints.

## F20.07

Kevin answered yes to recording one stock chart with Alpaca prints and the Schwab book. Row F20.07 (recorded October 31) already is that market, so its text and acceptance line now name the chart. No new row, the count stays 227, the row stays MISSING and unscheduled until its acceptance contract. [DECISIONS](../../DECISIONS.md#nov2-two-source-chart-and-cleanup).

## Cleanup (Kevin's authorization, November 2)

- **Removed:** 31 merged worktrees of the 34, and all 59 merged local branches (28 that had a worktree, 31 that did not; three of the 31 worktrees had no branch checked out). `monday-b-numbers-7c8239`'s empty folder stays until its session is archived (a shell stuck since 09:54 CT holds it).
- **Rule used:** a folder went only if clean and its commit was on `origin/main`, by `git worktree remove` without `--force`; a branch only if its commit was on `origin/main`.
- **Kept, work not on `main`:** the worktrees `codex-deploy-pr102-20261030` (`codex/claude-code-takeover`), `codex-desk-autostart` and `codex-traderbot-snapshot-spec`, and the branch `codex/deploy-pr102-20261030`. Kevin decides.
- **Not touched:** the branches' copies on GitHub.
- **Evidence kept (desk PC, not in git), in `runtime\claude-evidence\worktree-runtime-20261102\`:** every removed folder's `runtime\` (gate reports, design reviews, acceptance reports; 10 folders, 155 MB), and `deleted-branches.txt`, the name and commit of each deleted branch and how to restore one. Handoffs that name a gate run inside a removed worktree (for example `.claude\worktrees\install-weekend-anchor\runtime\gate\…`) now resolve there.
- **Hazard handled:** 17 of the removed folders linked `node_modules` to the live desk's own folder by a junction. A recursive delete through that link would have emptied the desk's packages, so each link was removed first without following it, and the live folder was checked after every removal (22 entries before and after).
- **Desk right after the cleanup:** recorder 0 failures, 0 stalls, all three sources connected.

## Checks actually run

Live desk checks above; `git worktree list` and the branch list afterwards. The first head, a62920e, failed the local gate because ACCEPTANCE had been edited by hand instead of through its script, and its fresh review found that plus a false sentence in finding 19, stale `env-guard` pointers in STATUS and an overstated cleanup line; a second head, 6b4d32c, passed the gate and its fresh review found one more stale pointer, an unsupported sentence about gate timing and STATUS lines still naming October 29 and b6e9b16; all corrected here. The gate and a fresh review on the final head are reported on the PR. No install: the live checkout stays on 6fb1eff.

## Limits

Item 19's cause is not known. Items 16–21 are not fixed.
