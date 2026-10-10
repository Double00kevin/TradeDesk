<a id="oct10-start-here"></a>
## Start here — October 10, 2026 UTC

TradeDesk is an independent local Windows analytical desk with offline charts/replay, exact fixture analysis panels and saved multiwindow workspaces. Current selected connection test is **TradeDesk connected through R|Trader Pro**, with Allow Plugins and no competing market-data login. Five existing bridge files and manual start are restored; fresh live acceptance remains unreported. Quantower/Optimus Flow is optional later.

Read [current instructions](AGENTS.md#oct10-reconciled-instructions), [canonical handoff/precise next action](STATUS.md#oct10-resume), [full multi-asset scope](PROJECT.md#oct10-scope), [actual architecture/UI](docs/DASHBOARD_DESIGN.md#oct10-implemented-architecture) and [exact offline/shared launch and owned stop](RUNBOOK.md#oct10-launch-stop). Offline uses stable8740; explicit shared UI uses8741/workspace.html and starts no recorder/provider. Credentials belong only in hidden local prompts for a separately user-operated run. No order test required.

[Capabilities](docs/PROVIDER_ADAPTERS.md#oct10-source-capabilities), [dated checks/commands/limits](docs/DASHBOARD_RESEARCH.md#oct10-check-ledger), [Git/backlog/evidence gaps](STATUS.md#oct10-git-state). Direct Phidias and separate Test/SampleOrder diagnostics are paused; RAPI conformance, historical S00/Chrome exceptions and production/monitor/performance gates remain open.

> Dated supersession, October 10: historical README commands/approval/pending-SDK descriptions below are retained as evidence. Use the current RUNBOOK launcher; npm start's original hub route is not the normal workspace launcher. No automatic process/provider action follows.

<a id="phidias-protocol-preparation"></a>
## Optional Phidias R|Protocol preparation — October 9, 2026

**STATUS: PARTIAL.** Independent V2-style Phidias ticker/history connection is prepared with public Rithmic Paper Trading / rprotocol.rithmic.com:443 / ttdv2_data_only0.1.0 settings. [Exact PowerShell check and private-input launch command](RUNBOOK.md#phidias-protocol-preparation), [offline checks and review stop](STATUS.md#phidias-protocol-preparation). No provider run, subscriptions, orders or workspace data wiring performed. This optional entrypoint is separate from the ordinary offline workspace and preserved Test/.NET conformance preparation; none starts automatically.

<a id="workspace-integration-entry"></a>
## Current launch — normal offline TradeDesk workspace — October 9, 2026

**STATUS: PARTIAL.** Chart, footprint, MBP ladder, persistence heatmap and MBO now share the ordinary workspace with independent panels/popouts and saved layouts. [Handoff/tests/limits](STATUS.md#workspace-integration-handoff); [short walkthrough](RUNBOOK.md#workspace-integration-operation). Execution/removal linkage is paused in backlog; completed components/calculations remain unchanged.

PowerShell, no admin:

```powershell
Set-Location 'C:\Users\doubl\Projects\TradeDesk'
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' .\scripts\start-workspace.mjs
```

Open http://127.0.0.1:8740/. Choose primary Source=Fixture equity (SYNTHETIC), View=Chart; add the four analysis views, Default arrangement, then pop out selected panels. Save workspace or Save named; use the same browser/origin and Reopen saved windows after relaunch. Existing recorded sources and /index.html remain available. OHLCV-only sources cannot supply depth/orders; all combined examples are synthetic and independent, not linked trades/books. Normal launcher is offline/inert and loads no credentials/providers; installed tools only, no dotenv/output deletion.

Verified in test-owned mirror/storage/profile:175 Node/223 guarded Python/type/build and111 fresh browser cases, including actual normal-launcher build/hub/Chrome restart and saved views/replay/settings/windows. Normal shared runtime/profile, physical-monitor placement, performance/power-loss/production gates remain unverified. Historical preservation/egress exceptions remain explicit in STATUS; no passed preservation claim for those runs. Full multi-asset roadmap remains intact. Changes uncommitted; stop for review. Older entrypoints below are historical and do not override this current command.


# TradeDesk

## Current entrypoint - 2026-10-06

[STATUS current stop point](STATUS.md#current-stop-point) owns the shared current state and completed local checkpoints. Slice2 tools/diagnostics/named workspaces and its multi-popout fix are committed with bounded actual Chrome acceptance; the preceding owned manual Rithmic integration has bounded technical acceptance and preserved recorded data. Normal hub use is offline/recorded. The optional manual Rithmic path is implemented, but Rithmic is stopped719145 and now awaits a [conformance response](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-correspondence), not SDK delivery. No approved ongoing live use, restart, Slice3/default-route promotion, credentials/provider action, new commit or push follows. No remote is configured in the current read-only audit. [PROJECT](PROJECT.md#current-scope), [DECISIONS](DECISIONS.md#current-decisions) and [RUNBOOK](RUNBOOK.md#current-operations) retain their ownership roles.

> Historical (October5 documentation/proof entrypoint below), superseded by [current stop point](STATUS.md#current-stop-point). Original wording/evidence retained; it is not the current implementation ceiling or action queue.

## Documentation entrypoint - 2026-10-05 Central

Later scope supplement: the user separately approved the [bounded offline Dockview proof](DECISIONS.md#dockview-proof-decision), including resize/pop-out/settings restore and acceptance fixes. Earlier documentation-only wording below describes the preceding slice. [STATUS](STATUS.md#dockview-proof-slice) owns the current verified proof verdict and remaining manual checks; full integration/provider work/code commit remain unapproved.

[STATUS](STATUS.md#current-state) is the single current state/backlog; [PROJECT](PROJECT.md#current-scope) owns scope, [DECISIONS](DECISIONS.md#current-decisions) choices/provenance and [RUNBOOK](RUNBOOK.md#current-operations) operations. [Design](docs/DASHBOARD_DESIGN.md) records baseline/rules/features/roadmap/acceptance; [research](docs/DASHBOARD_RESEARCH.md) dated sources/ideas/questions. October 5 approval is documentation only, not candidate code/upgrade/provider work. Rithmic SDK review waits; GitHub deferred. Evidence below is historical, not today's action queue.


> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Original report below is dated evidence, not current token validity or renewed authorization.

## Current owned Schwab acceptance and stop point - 2026-10-04

User-operated owned bootstrap succeeded at 00:17 UTC; one SPY REST quote parsed at 00:30 UTC (HTTP 200, rowCount 1); explicit manual renewal succeeded at 00:31 UTC with expiresAt 2026-10-04T01:01:07.769632+00:00 and service com.tradedesk.local.schwab. Read-only local validation at 00:32:30.529694 UTC confirmed the saved renewed bundle, exact expiry, client-config binding, access/refresh token presence, verified HTTPS callback and omitted request scope. No values were exposed; socket construction and credential writes were denied. This implementation performed zero provider/refresh calls or credential writes. Evidence is user-quote-result.json, user-renewal-result.json and post-renewal-local-status.json under ignored output/schwab-auth.

Accepted scope: user-operated owned bootstrap, ONE pre-renewal parsed SPY REST quote, explicit user-operated renewal and independent local saved-bundle read/binding verification. No post-renewal quote check, freshness/streaming/market-open/full-session/candle-finality/history/options/new-grant full-capture acceptance. Expiry is an observation, not a future-validity promise. There is no unattended renewal, scheduler, feed, automatic retry or provider dependency in offline startup/export; capture/probe never renew automatically. Current consumers use only project-owned modules and the single native com.tradedesk.local.schwab/oauth_token bundle; no legacy dirs/config/helper/venv/keyring/credential fallback. No old credentials were copied or app permissions changed; the existing app can have Accounts and Trading rights, while this tool issues no account/order requests.

STOP tonight: user is done with terminal steps, and no additional quote, refresh or capture is requested. Later separately scoped work may verify one post-renewal quote and bounded QQQ/SPY history/options/capture, then actual market-open/session/extended-hours/recovery requirements; expiration may require newly authorized manual renewal. Rithmic remains gated on the requested SDK email and license/schema/rights/entitlements review, with Phidias preferred for evaluation. The SDK email does not gate completed Schwab work. Full archive ingestion/depth reconstruction, deferred preservation P3, retention/deletion decisions and unrelated authorizations remain pending; no deletion/push/schedule/provider startup. Separate-drive recovery is user-attested, not independently inspected here. This current summary supersedes earlier unconfigured/pending/expiry checkpoints below, which are historical.


Current Schwab-only work supersedes the earlier SDK-email stop: owned native-Windows bootstrap/manual renewal is implemented and mocked-tested; user-reported bootstrap succeeded and the owned bundle was locally validated at 2026-10-04 00:18:16 UTC; the user-operated one-GET SPY quote parsed with HTTP 200/one row at 00:30 UTC; user-operated manual renewal succeeded at 00:31 UTC and its saved expiry/binding was verified at 00:32:30 UTC; post-renewal quote and broader capture acceptance remain pending. Auth persistence now uses one coherent owned oauth_token bundle; all consumers enforce binding and hidden prompts fail closed. Exact owned target and handoff are in RUNBOOK and docs/SCHWAB_CONNECTION.md. No keyring/legacy environment is needed. User-attested separate-drive backup was not independently inspected here and does not authorize deletion.

Windows offline NQ/ES/QQQ/SPY chart/replay desk with independently installed local tools and owned recorded data.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). These two named C: copies retain their historical verification facts. User personally verified an additional other-drive copy October 3 at 22:58 UTC; no creation/reverification task remains. Auth/setup clauses below are superseded by the current provider boundary.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. A separately approved other-device/offline backup and independent review remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The owned native credential target is `com.tradedesk.local.schwab/oauth_token`. User bootstrap reported success at 2026-10-04 00:17 UTC, and read-only local validation confirmed its coherent bundle/binding at 00:18:16 UTC with expiry 00:46:50.724023 UTC. No old Credential Manager fallback or keyring dependency remains. The pure AuthPlan still refuses implicit execution; explicit owned bootstrap/renewal is separate. Saved Schwab export remains offline. One user-operated pre-renewal SPY quote and explicit renewal are accepted; post-renewal quote and broader history/options/capture remain pending; this status check made no provider/refresh call or credential write. Expiry was valid only as observed, not a future access guarantee.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

Start: `npm.cmd start`, then http://127.0.0.1:8740. Build and recovery instructions are in RUNBOOK.md. PROJECT.md defines the approved boundaries; STATUS.md records checks; DECISIONS.md records provenance; docs/HISTORY_SAMPLE.md separates preserved archives from chart intake. Saved chart/export paths require no authentication.
