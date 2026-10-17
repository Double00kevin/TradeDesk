<a id="oct10-reconciled-instructions"></a>
## Current instructions — October 17, 2026

Kevin's direction (October 17, 2026): continue through PROJECT's [ordered remaining-work plan](PROJECT.md#ordered-remaining-work-plan) until it is complete, without per-step approval. Claude Code sessions (cloud or on Kevin's PC) deliver each batch on its own feature branch; Kevin reviews and merges. Agents never merge to or push `main`. No new data spending. PROJECT's full scope remains intact.

Read [STATUS](STATUS.md#oct10-resume), [PROJECT](PROJECT.md#oct10-scope), [DECISIONS](DECISIONS.md#oct10-shared-host-decision), [RUNBOOK](RUNBOOK.md#oct10-launch-stop) and [docs/LIVE_PROTOCOL.md](docs/LIVE_PROTOCOL.md). The product is the desk started by `TradeDesk.cmd` (server/desk, src/desk, scripts/rithmic_bridge): live Rithmic through R|Trader Pro plug-in mode, simulator, recorder/replay, Schwab (TradeDesk's own login: stocks/ETFs and option chains for gamma), alerts, backtest and journal. Kevin's direction is to build the complete desk without per-step approval. **PROJECT.md is the single authoritative master scope and completion checklist, including every retained feature/study and built/partial/missing/blocked state.** Maintain its rows in place; delivery summaries cannot drop scope. D02–D10 are consolidated there; DECISIONS retains approval history.

Standing rules (Kevin, every chat): no live order execution; no credential, login or provider actions; no process start/stop/restart; no git commit or push — unless Kevin approves that specific action in the current chat. Building and offline tests are allowed; starting the desk, the bridge or R|Trader Pro is Kevin's action. A Claude Code session (cloud or on Kevin's PC) may commit and push its own feature branch only when Kevin's prompt for that session says so. A session on Kevin's PC works in the live folder, so its build refreshes the running desk's pages; Kevin accepts that (October 17). Keep docs short and update current sections in place — no new stacked pointer layers. Earlier dated instructions (October 3–9) are in git history and are historical.

# TradeDesk operating instructions

Read PROJECT.md, STATUS.md, DECISIONS.md and RUNBOOK.md. CLAUDE.md points here. User scope and explicit authorization take precedence.

- Work inside this independent repository. TTD-V2 and TTD-V3 are read-only source references.
- Never access credentials, call providers, manage feeds/tasks, modify accounts, send cloud data or push Git without separate authorization.
- Bind the hub to 127.0.0.1; no broker/order dependency belongs in this phase.
- Keep recorded data, runtime layouts, tools installed at runtime, generated bundles/screenshots/logs and secrets outside Git.
- Do not reuse the existing %LOCALAPPDATA%\TradeDesk\Logs location. Runtime is this repository's runtime/.
- New tools consume host state/history contracts. No static registry editing or host rebuild for tool installation.
- Trusted local same-origin tool bundles are not sandboxed. New backend capabilities may require deployment.
- Keep latest state separate from ordered events; do not conflate trades/bar transitions.
- Every slice states the visible outcome, changes, checks actually run, limitations and next action in STATUS.md.
- Use independent expected-value tests plus browser acceptance. Never claim recorded/session/live acceptance from synthetic fixtures.
- Deliver coherent feature batches as one staged patch. Before handoff, check the risky boundaries relevant to that batch: instrument/source changes, replacements and repeated corrections, cache invalidation, missing/partial data, exact time/session edges and no-future-data behavior. Choose focused checks from actual risks; do not impose an exhaustive matrix on every change.
- Derive expected answers independently of the implementation and exercise the real calculation/call path. For cached results, compare against a fresh calculation after relevant state changes; passing append-only examples or source-string assertions alone is insufficient.
- Reuse suitable shared calculations and established implementations instead of duplicating them; verify provenance and licensing for external code. Consolidate material findings into one correction request. Cosmetic gaps and deferred acceptance stay open without blocking delivery unless they cause a concrete correctness, usability or data-loss problem.
- Kevin's October 15 direction: focused per-change checks only; no window/monitor/restart/workload/endurance testing rounds now. Browser/native/live acceptance remains open for a later scheduled acceptance phase, except that Windows/browser acceptance of the October 14–15 installed layers runs before the next feature batch (Kevin, October 17; see PROJECT's ordered plan); do not label offline checks as acceptance. Production installation still needs package-specific release and confirmation the desk is stopped.
- Preserve original source commits and provenance; no whole repository/environment copies.
- No automatic sub-agent delegation is required. Remote: github.com/Double00kevin/TradeDesk (private). `main` is Kevin's; agents work on feature branches.

- Legacy V2/V3 need not remain running. Preserve their source/data; only the separately authorized shutdown operator manages legacy processes/tasks. RUNBOOK.md owns the logical-job registry.
