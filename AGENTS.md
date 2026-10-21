<a id="oct10-reconciled-instructions"></a>
## Current instructions — October 21, 2026

Kevin's direction (October 21, 2026): build PROJECT's full Complete scope to 100% through the [path to completion](PROJECT.md#ordered-remaining-work-plan) without stopping for approvals. Claude (this project's manager) runs it: Claude Code cloud sessions build each batch on its own feature branch and push it; Claude reviews, re-runs every check, merges to `main`, installs on Kevin's desk and checks it there, then starts the next batches. Kevin is not asked to merge, restart or approve. No new data spending. PROJECT's full scope remains intact; licensed-data rows stay in the appendix outside Complete (October 17).

Read [STATUS](STATUS.md#oct10-resume), [PROJECT](PROJECT.md#oct10-scope), [DECISIONS](DECISIONS.md#oct10-shared-host-decision), [RUNBOOK](RUNBOOK.md#oct10-launch-stop) and [docs/LIVE_PROTOCOL.md](docs/LIVE_PROTOCOL.md). The product is the desk started by `TradeDesk.cmd` (server/desk, src/desk, scripts/rithmic_bridge): live Rithmic through R|Trader Pro plug-in mode, simulator, recorder/replay, Schwab (TradeDesk's own login: stocks/ETFs and option chains for gamma), alerts, backtest and journal. Kevin's direction is to build the complete desk without per-step approval. **PROJECT.md is the single authoritative master scope and completion checklist, including every retained feature/study and built/partial/missing/blocked state.** Maintain its rows in place; delivery summaries cannot drop scope. D02–D10 are consolidated there; DECISIONS retains approval history.

Standing rules (Kevin, October 21): never live order execution; never credential, login or provider-account actions (Kevin's logins, R|Trader Pro and Schwab sign-in stay his). Claude may commit, push, merge to `main`, delete merged branches, and stop/restart the desk (`TradeDesk.cmd stop` / start) at any time to install and check work. A cloud session commits and pushes only its own feature branch and never merges; if its push is refused it hands back a patch. A session on Kevin's PC works in the live folder, so its build refreshes the running desk's pages (accepted October 17). Own-definition studies (step 11 and BLOCKED register names): Claude writes the definitions from public descriptions, labelled as TradeDesk's own; Kevin may change them later (October 21). Keep docs short and update current sections in place — no new stacked pointer layers. Earlier dated instructions are in git history.

# TradeDesk operating instructions

Read PROJECT.md, STATUS.md, DECISIONS.md and RUNBOOK.md. CLAUDE.md points here. User scope and explicit authorization take precedence.

- Work inside this independent repository. TTD-V2 and TTD-V3 are read-only source references.
- Never access credentials, call providers outside the desk's own data paths, or modify accounts. Pushing branches and merging to `main` follow the October 21 standing rules above.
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
- No automatic sub-agent delegation is required. Remote: github.com/Double00kevin/TradeDesk (private). Feature sessions work on feature branches; Claude merges to `main` after review (October 21).

- Legacy V2/V3 need not remain running. Preserve their source/data; only the separately authorized shutdown operator manages legacy processes/tasks. RUNBOOK.md owns the logical-job registry.
