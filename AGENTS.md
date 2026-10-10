<a id="oct10-reconciled-instructions"></a>
## Current instructions — documentation reconciliation — October 10, 2026 UTC

Read [canonical current handoff](STATUS.md#oct10-resume), [scope and roadmap](PROJECT.md#oct10-scope), [decision](DECISIONS.md#oct10-shared-host-decision) and [current launch/stop procedure](RUNBOOK.md#oct10-launch-stop) first. Kevin's current selected test is **TradeDesk connected through R|Trader Pro**, locally with Allow Plugins enabled, without a competing market-data login. Quantower/Optimus Flow is optional later; installation is not a current acceptance prerequisite. The five-file restoration and offline checks are complete; fresh user-operated acceptance remains unreported. Normal offline mode remains available.

This task authorizes documentation writes only. No agent credential access/execution, provider connections, orders, network/security/settings/process changes, engineering tests, runtime recording edits, commits, pushes, deletions or communications. Do not automatically run any launcher. Direct Phidias R|Protocol, Test conformance and official SampleOrder diagnostics remain paused/separate; RAPI conformance remains pending. S00 preservation and early S01 Chrome-egress exceptions remain unresolved.

> Dated supersession, October 10: all earlier “current,” “next,” approval and stop pointers below retain their historical evidence; they are superseded for present actions by this section and STATUS#oct10-resume. Phase2 retirement is superseded only for the five restored shared bridge files and manual recorder start. The prior operating rules still apply within current user scope.

## Current Rithmic continuity — Phidias Protocol preparation — October 9, 2026

[Current authorized scope and checks](STATUS.md#phidias-protocol-preparation) and [commands/review stop](RUNBOOK.md#phidias-protocol-preparation) supersede prior Test/.NET next-action instructions. Latest user selected V2's Phidias ticker/history-only R|Protocol path, prepared independently with verified public reference values and no source credentials. No agent credentialed run, network/security change, subscriptions/orders, external communications, commit or push. Do not restart conformance work or retired entrypoints automatically. Preserve previous evidence and S00/Chrome exceptions; normal offline operation remains unchanged.

## Current Rithmic preparation pointer — October 9, 2026

[Phase3 connection-only preparation](STATUS.md#rithmic-phase3-preparation) and [exact commands/stopping point](RUNBOOK.md#rithmic-phase3-preparation) supersede the earlier SampleOrder order/network-pair proposal. User clarified the objective is the October6 `kehi:TradeDesk.RithmicBridge` Test TradingSystem observation. The minimal application is built offline; no credentialed execution, security/network change or communication is authorized. SampleOrder remains unchanged and separate. Preserve historical evidence and outstanding S00/Chrome exceptions. Read the current local worktree before interpreting older commands.

## Current Rithmic continuity pointer — October 9, 2026

[Phase2 archive/retirement/offline baseline](STATUS.md#rithmic-baseline-phase2) and [current operations/rollback](RUNBOOK.md#rithmic-baseline-phase2) supersede older Rithmic ready-to-run/response-pending instructions. Official sample identity/source remain unchanged; usage-only acceptance completed, no provider/order execution authorized. Old entrypoints are retired; review stop. Existing workspace work and historical exceptions remain preserved. Read the local worktree and current STATUS before using historical commands.

## Current continuity pointer - October 7, 2026

Read the [latest continuity and authorization gate](STATUS.md#oct7-continuity) before interpreting older checkpoints. [Provider evidence](docs/PROVIDER_ADAPTERS.md#oct7-diagnostic-evidence) and [current operations](RUNBOOK.md#oct7-handoff) own the latest log request and pending action. RAPI has replied requesting logs; conformance approval remains pending. New repo-scoped chats must read the local worktree; creating a desktop project does not guarantee transfer of prior chat context.

# TradeDesk operating instructions

Read PROJECT.md, STATUS.md, DECISIONS.md and RUNBOOK.md. CLAUDE.md points here.
User scope and explicit authorization take precedence. Normal operation is offline/recorded. The optional owned manual Rithmic path is implemented with bounded historical technical acceptance, but it is stopped and [conformance response is pending](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-correspondence). Implementation/SDK receipt/testing does not authorize ongoing live use or a restart. [STATUS current stop point](STATUS.md#current-stop-point) owns completed checkpoints and active scope; all action-time rules below remain in force. Slice3 is not approved.

> Historical (original offline implementation phase), superseded by [current stop point](STATUS.md#current-stop-point). Original wording: “User scope and explicit authorization take precedence. Current implementation is offline only.” Normal offline independence and the separate provider/credential authorization rules remain mandatory.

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
- Preserve original source commits and provenance; no whole repository/environment copies.
- No automatic sub-agent delegation is required. No remote repository is configured.

- Legacy V2/V3 need not remain running. Preserve their source/data; only the separately authorized shutdown operator manages legacy processes/tasks. RUNBOOK.md owns the logical-job registry.
