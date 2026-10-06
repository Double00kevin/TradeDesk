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
