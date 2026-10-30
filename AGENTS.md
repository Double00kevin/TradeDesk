<a id="oct10-reconciled-instructions"></a>
## Current instructions — October 29, 2026

**Product direction (Kevin, October 26, 2026; [vision](PROJECT.md#product-vision), [outcomes](PROJECT.md#product-outcomes), [decision](DECISIONS.md#oct26-product-direction)).** TradeDesk is Kevin's own local multi-market analysis platform. DeepChart Pro, DeepDOM and DeepGamma are references and sources of inspiration, not a product to clone: exact parity is not the success metric, a different calculation is not a defect when it serves the approved analytical purpose and is accurate, explainable, independently testable and reliable, and no commercial product is bought, installed, launched or reverse-engineered for this work without Kevin's decision (a purchase is recommended only to settle a specific, important uncertainty that public research and testing cannot). Development is public-information-first. Recorded in PR #88; approved in principle by Kevin on October 26 with three adjustments (committed Differentiation milestones, the post-V1 order, the v16 material as inspiration rather than a mandatory UI design) and effective at its merge. Three outcomes frame the work: Foundation (V1) first; after it, Capabilities (the rest of the 220 rows, then improvements by analytical benefit) and Differentiation (custom GEX analytics and embedded AI — essential objectives whose architecture is protected now and whose milestones G1–G3 / A1–A3 are [committed in PROJECT](PROJECT.md#differentiation-milestones), outside the 220-row count until their acceptance contracts exist and not yet authorized for implementation) prioritized together by analytical value, dependencies and practical importance. The parity research informs; it adds no requirement by itself.

Kevin's direction (October 21, kept): build PROJECT's full Complete scope to 100% through the [path to completion](PROJECT.md#ordered-remaining-work-plan). No new data spending. PROJECT's full scope remains intact; licensed-data rows stay in the appendix outside Complete (October 17).

<a id="operating-policy"></a>
**Operating policy (Kevin, approved October 25, 2026).** This policy supersedes the October 21 operational rules wherever they conflict: "without stopping for approvals", "Kevin is not asked to merge, restart or approve", merging and deleting branches at any time, and building in the live folder. Those are kept in git history as history.

- <a id="role-split"></a>**Roles (Kevin, October 29).** **Claude Code owns engineering delivery:** implementation, fixes, scripts, test harnesses, testing and acceptance infrastructure, technical configuration, engineering automation, PRs, merges and deployments under this policy; Claude also maintains the authoritative project documents. Routine engineering problems, including window management, test instruments, races, evidence collection and reasonable recovery, stay with Claude.
  **Codex / ChatGPT is Kevin's sidekick:** advice, explaining status and options, checking evidence and scope against the authoritative files, independent review of exact proposed commits, identifying risks and preparing briefs for Claude. Findings go to Claude to implement. Codex does not write application code, fixes, scripts, tests or engineering automation, or independently take over engineering scheduling, merges or deployments. Kevin may request documentation updates or bounded operational assistance explicitly, as with cancelling Codex's October 30 jobs; that is not standing engineering ownership. This split supersedes older GPT document-ownership wording and prior Codex engineering activity. Kevin retains product/scope/spending decisions, provider logins/account actions, physical checks and high-risk wave deployment decisions.
- **Order of work.** The [product outcomes](PROJECT.md#product-outcomes): first the [V1 daily-use milestone](PROJECT.md#v1-milestone) (Foundation); after it, the remaining Capabilities work (the open rows, then improvements chosen by analytical benefit) and the committed [Differentiation milestones](PROJECT.md#differentiation-milestones) G1–G3 / A1–A3, prioritized together by analytical value, dependencies and practical importance — custom GEX and embedded AI are not postponed automatically behind every remaining row — with their architectural requirements respected in every change and no implementation of a milestone before Kevin approves its acceptance contract. V1 is a tracked milestone, not a scope reduction. After each wave, Claude picks the next feasible work from PROJECT and the [acceptance backlog](docs/handoff/2026-10-24-acceptance-status.md) on its own; a vendor difference from the [reference research](docs/research/deepcharts-parity-2026-10-26/README.md) is work only after Kevin records it as a row. A task blocked on data or on Kevin is recorded in STATUS, and work continues on another independent task.
- **Claude does without asking:**
  - code, harness and doc changes on feature branches, in a separate git worktree (never in the live checkout);
  - focused tests and opening PRs;
  - choosing instruments Kevin's subscriptions already cover for checks;
  - arranging test windows;
  - one retry of a check, when the cause is identified as a race or a harness problem and no other job is running;
  - one-time local scheduled tasks for live-window jobs of an approved wave, each with a time window and a duplicate-run guard;
  - acceptance notes and counts, only from report evidence on the current build plus an independent review of the looks.
- **Merge gate (modified Gate A).** Claude merges a low-risk development, harness or docs PR only when all of these hold:
  - the CI workflow (`.github/workflows/ci.yml`) concluded **success on the exact head commit**: an absent, skipped, stale or failing check is not a PASS. The only tolerated test failures are the known guarded-environment exceptions listed by exact name in `tests/known-failures.json` (9 on October 26), and every CI report states how many it allowed;
  - an **independent review of that exact head commit is complete**: a Codex review whose reviewed commit equals the head, or a fresh reviewer that has not seen the author's reasoning. A review of an older commit does not count, and every push needs a fresh one;
  - the focused checks for the change were run and are reported in the PR;
  - no review finding or comment is unresolved;
  - the merge is pinned to that head (`gh pr merge --merge --match-head-commit <sha>`).

  A Codex review with no findings does not replace test evidence. Branch protection is not available on this repository's plan, so Claude enforces the gate.
- **High-risk changes** touch core market-data correctness, recording durability, recovery, the provider bridge or other high-risk runtime behavior. They get an independent review (a fresh reviewer that has not seen the author's reasoning). Kevin then makes **one deployment decision per wave**, not per step.
- **Desk and live runs.**
  - The live checkout (`C:\Users\doubl\Projects\TradeDesk`) stays on `main`. It changes only to install a merged change: stop, `git pull --ff-only`, detached start.
  - Desk stop or restart only to install merged code or to recover a desk that isn't working. Never while a live acceptance run or market-hours scheduled job is active, and always reported.
  - During an active live acceptance run or endurance run, nothing edits, installs, rebuilds or tests against the live checkout, and no significant CPU, memory, disk or browser load is added. Offline work then runs only where it cannot touch the measured workload (GitHub CI runners).
  - One resource-heavy job at a time.
- **Escalate to Kevin, in batches:**
  - product or scope decisions;
  - spending or subscriptions;
  - credentials, logins, trading or account actions;
  - physical verification only Kevin can do;
  - the wave-level deployment decision for high-risk changes.
- **Reports.** A short milestone report per wave: delivered, evidence, blocked, next. Every merge is reported with its PR or commit URL, exact SHA, a change summary, the checks actually run and the evidence still missing.

Read [STATUS](STATUS.md#oct10-resume), [PROJECT](PROJECT.md#oct10-scope), [DECISIONS](DECISIONS.md#oct10-shared-host-decision), [RUNBOOK](RUNBOOK.md#oct10-launch-stop) and [docs/LIVE_PROTOCOL.md](docs/LIVE_PROTOCOL.md). The product is the desk started by `TradeDesk.cmd` (server/desk, src/desk, scripts/rithmic_bridge): live Rithmic through R|Trader Pro plug-in mode, simulator, recorder/replay, Schwab (TradeDesk's own login: stocks/ETFs and option chains for gamma), alerts, backtest and journal. Kevin's direction is to build the complete desk without per-step approval. **PROJECT.md is the single authoritative master scope and completion checklist, including every retained feature/study and built/partial/missing/blocked state.** Maintain its rows in place; delivery summaries cannot drop scope. D02–D10 are consolidated there; DECISIONS retains approval history.

Standing rules (Kevin, October 21; still in force): never live order execution; never credential, login or provider-account actions (Kevin's logins, R|Trader Pro and Schwab sign-in stay his). Commits, pushes, merges, branch deletion (only after Kevin authorizes it for that branch) and desk stop / start follow the [operating policy](#operating-policy) above. A cloud session commits and pushes only its own feature branch and never merges; if its push is refused it hands back a patch. When Claude starts the desk from a remote session, it starts it outside that session's process tree (`Invoke-CimMethod Win32_Process Create` with `cmd.exe /c TradeDesk.cmd` in the repo folder): on October 22 a Claude desktop-app update at 07:35 CT ended the remote shell's process tree, and the desk started from it (supervisor and hub) went with it, unlogged — recording stopped until 09:01 CT. Own-definition studies (step 11 and BLOCKED register names): Claude writes the definitions from public descriptions, labelled as TradeDesk's own; Kevin may change them later (October 21). Keep docs short and update current sections in place — no new stacked pointer layers. Earlier dated instructions are in git history.

# TradeDesk operating instructions

Read PROJECT.md, STATUS.md, DECISIONS.md and RUNBOOK.md. CLAUDE.md points here. User scope and explicit authorization take precedence.

- Work inside this independent repository. TTD-V2 and TTD-V3 are read-only source references.
- Never access credentials, call providers outside the desk's own data paths, or modify accounts. Pushing branches and merging to `main` follow the [operating policy](#operating-policy).
- Bind the hub to 127.0.0.1; no broker/order dependency belongs in this phase.
- Keep recorded data, runtime layouts, tools installed at runtime, generated bundles/screenshots/logs and secrets outside Git.
- Do not reuse the existing %LOCALAPPDATA%\TradeDesk\Logs location. Runtime is this repository's runtime/.
- New tools consume host state/history contracts. No static registry editing or host rebuild for tool installation.
- Trusted local same-origin tool bundles are not sandboxed. New backend capabilities may require deployment.
- Keep latest state separate from ordered events; do not conflate trades/bar transitions.
- Every batch writes its full report (visible outcome, changes, checks actually run, limits, desk checklist) to `docs/handoff/<date>-<branch>.md` and adds one short bullet (≤3 lines, linking it) to STATUS's current section. Only Claude, at merge, updates PROJECT row states and the plan, so parallel branches do not collide on PROJECT/STATUS paragraphs.
- Use independent expected-value tests plus browser acceptance. Never claim recorded/session/live acceptance from synthetic fixtures.
- Deliver coherent feature batches as one staged patch. Before handoff, check the risky boundaries relevant to that batch: instrument/source changes, replacements and repeated corrections, cache invalidation, missing/partial data, exact time/session edges and no-future-data behavior. Choose focused checks from actual risks; do not impose an exhaustive matrix on every change.
- Derive expected answers independently of the implementation and exercise the real calculation/call path. For cached results, compare against a fresh calculation after relevant state changes; passing append-only examples or source-string assertions alone is insufficient.
- Reuse suitable shared calculations and established implementations instead of duplicating them; verify provenance and licensing for external code. Consolidate material findings into one correction request. Cosmetic gaps and deferred acceptance stay open without blocking delivery unless they cause a concrete correctness, usability or data-loss problem.
- Checks (October 21): focused per-change checks plus one desk check per wave (at most 10 items on the 2026-10-12 replay, run by Claude on Kevin's desk). Only defects that break real use (wrong numbers, data loss, feed drops, crashes) block the next wave; cosmetic items go to the residuals batch. Workload/endurance/window acceptance runs in the final acceptance wave. Do not label offline checks as acceptance.
- Preserve original source commits and provenance; no whole repository/environment copies.
- No automatic sub-agent delegation is required. Remote: github.com/Double00kevin/TradeDesk (private). Feature sessions work on feature branches in their own worktree; merges follow the [operating policy](#operating-policy).

- Legacy V2/V3 need not remain running. Preserve their source/data; only the separately authorized shutdown operator manages legacy processes/tasks. RUNBOOK.md owns the logical-job registry.
