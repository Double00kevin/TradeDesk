# November 2, 2026 — desk checklist, F20.07 wording, branch cleanup (`docs/desk-checklist-nov2`, docs only)

## Visible outcome

Nothing changes on the desk; this branch is documents. The install's five-item checklist passed on the live desk, three new findings are written down, Kevin's chart with prints and book is in the queue as row F20.07, and the merged working folders and branches on this PC are gone.

## Desk checklist

Results and evidence are in the [findings file](2026-11-02-monday-findings.md), "Desk checklist" section: five of five PASS on 6fb1eff, run in the built-in browser pane at 13:52–13:55 CT. The pane was closed afterwards. Not exercised: the Disconnect button's ask-first step, which stays on its test.

## Findings added

Items 19–21 in the findings file. Item 19 (prints missing from the Alpaca stream in ordinary minutes at 13:27–13:28 CT) is the one that matters: it is a data gap, cause unknown, and the paid feed carries far more prints.

## F20.07

Kevin answered yes to recording one stock chart with Alpaca prints and the Schwab book. Row F20.07 (recorded October 31) already is that market, so its text and acceptance line now name the chart. No new row, the count stays 227, the row stays MISSING and unscheduled until its acceptance contract. [DECISIONS](../../DECISIONS.md#nov2-two-source-chart-and-cleanup).

## Cleanup (Kevin's authorization, November 2)

- **Removed:** 31 merged worktrees of the 34, and their 28 local branches (three of the 31 had no branch). `monday-b-numbers-7c8239`'s empty folder stays until its session is archived (a shell stuck since 09:54 CT holds it).
- **Rule used:** a folder went only if clean and its commit was on `origin/main`. `git worktree remove` without `--force`.
- **Kept, work not on `main`:** `codex-deploy-pr102-20261030` (`codex/claude-code-takeover`), `codex-desk-autostart`, `codex-traderbot-snapshot-spec`. Kevin decides.
- **Not touched:** the branches' copies on GitHub and local merged branches without a worktree.
- **Evidence kept:** every removed folder's `runtime\` (gate reports, design reviews, acceptance reports; 10 folders, 155 MB) in `runtime\claude-evidence\worktree-runtime-20261102\<worktree>\` on the desk PC, not in git. Handoffs that name a gate run inside a removed worktree (for example `.claude\worktrees\install-weekend-anchor\runtime\gate\…`) now resolve there.
- **Hazard handled:** 17 of the removed folders linked `node_modules` to the live desk's own folder by a junction. A recursive delete through that link would have emptied the desk's packages, so each link was removed first without following it, and the live folder was checked after every removal (22 entries before and after).
- **Desk during the cleanup:** recorder 0 failures, 0 stalls, all three sources connected.

## Checks actually run

Live desk checks above; `git worktree list` and the branch list afterwards; the local gate and an independent review on this branch's head (reported on the PR). No install: documents only, and the live checkout stays on 6fb1eff.

## Limits

Item 19's cause is not known. Items 16–21 are not fixed.
