# Decisions and provenance

## Current documentation stop point - 2026-10-06

[STATUS current stop point](STATUS.md#current-stop-point) owns completed reviewed checkpoints aca9314e38b258a782677299ecfe58f7dedb3ecd and e29764b0834c811a4cdc6a7662d1ce21d6100ce5, bounded acceptance, limitations and next action. Normal operation remains offline/recorded. Actual Rithmic is stopped at719145 awaiting [conformance response](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-correspondence); SDK delivery and technical acceptance are complete. The October 6 14:42 UTC approval covers documentation reconciliation only, without a new commit, push, provider restart or Slice 3/default-route promotion.

> Historical/superseded: the chronological records below preserve original approvals, evidence and pending-review/checkpoint/SDK-wait wording. The linked current stop point supersedes those pending actions. Historical provider acceptance grants no renewed credential/provider authorization; operational commands remain references requiring separate action-time authorization.

<a id="current-decisions"></a>
<a id="workspace-slice2-decision"></a>
### Slice 2: movable tools/diagnostics and named workspace saving - 2026-10-06

User approval supplied by parent: after “Next is Slice 2: movable tools/diagnostics panels and named workspace saving”, Kevin replied “sounds good lets do it” (Sentinel_55d73d198c288191811bfa250cf7aaa4, October 6 04:04 UTC). This approval supersedes older Slice 2 held/deferred language only for this bounded implementation. Baseline is reviewed local Rithmic checkpoint aca9314e38b258a782677299ecfe58f7dedb3ecd.

Keep `/workspace.html` isolated. Reuse Dockview and main-owner/child-close/restore-docked policy. Each installed tool instance owns stable identity/settings and consumes the designated primary chart's existing latest-state and ordered-bar contracts; focus does not retarget it. Diagnostics remain read-only. Runtime catalog discovery supports independently installed bundles without a static tool registry or host rebuild. Version 2 descriptions migrate version 1 chart/watch settings without changing identities. Named snapshots live in a separate versioned browser/origin-local library; one atomic write replaces an explicitly named snapshot, with failed writes retaining prior bytes. No automatic named overwrite during edits. Unsupported/corrupt data is withheld without deletion. Legacy runtime current/named layouts remain independent; explicit current import can copy tool settings, never write the old desk.

Safeguards: existing three-chart bound, twelve tool instances, one diagnostics panel, thirty-two named snapshots and bounded serialized sizes. These are current capacity bounds, not product destination limits. No default-route promotion, reports/Slice 3 migration, export/cross-origin sync, provider/credential/feed operation, legacy-process control, deletion, commit or push. Rithmic remains stopped and recordings preserved. [Implementation and evidence](STATUS.md#workspace-slice2); independent review is next.

User manual multi-popout regression (14:01 UTC, Sentinel_0a763cfe32f48191a70bab40c051ae48) is a correction within this approved Slice2. Toolbar target must follow clicked/active panel, including destination iframe content; tool context remains designated-primary. Already-external panel requests focus the existing child and pending duplicate requests are withheld per panel, while distinct panel requests remain independent. Native two-chart/three-mixed-window return/close/main-close and saved-restore acceptance is required. Rithmic conformance is now explicitly pending, with no provider restart scope. [Reproduction/fix/checks](STATUS.md#workspace-slice2); focused independent review before renewed user handoff.

Final scoped approval: focused review and bounded actual Chrome acceptance completed with exact original storage restoration and stopped Rithmic. At14:27:43 UTC user Sentinel_c24ce54fbf7c8191b687d99a0b640020 said “yes” to assistant Sentinel_65473bbf1bb08191bb09b9410840c057 asking “Ready for a local Slice 2 commit?” after reporting that acceptance. Authorizes one local implementation/tests/docs checkpoint including the multi-popout correction, explicitly excluding runtime recordings, browser artifacts/profiles, generated bundles, secrets and vendor SDK binaries. No push/provider/credential/deletion/Slice3 scope. Earlier review/commit-pending wording is historical; [STATUS](STATUS.md#workspace-slice2) owns acceptance/remaining limits.

<a id="rithmic-integration-decision"></a>
### One actual Rithmic integration package before Slice2 - 2026-10-05

Accepted bounded implementation/checkpoint supplement - 2026-10-06: actual user-operated live/history/MBO/Stop/reopen gates and final diagnostic re-review accepted (02:56,31focused tests;181full Python passed). User approved one local commit at03:59:18 UTC, Sentinel_4d1abe95323c8191a70df585f00024e0, in response to Sentinel_a195a17e7dd88191be5648ea20b0c21b. Commit scope is reviewed Rithmic implementation, original source probes, tests and associated documentation; excludes vendor SDK/runtime data/secrets/generated evidence. No push/provider/credentials/deletion/Slice2 implementation authorized by checkpoint. [Final bounded results/limits](STATUS.md#rithmic-integration-package). Earlier pending gates/no-commit wording below describes preceding scope.

User clarified feasibility closure was insufficient and approved the complete package at23:30:56 UTC, Sentinel_fc430c76e92c8191ba64333457011fa4. Own .NET plug-in bridge,existing recorder,live NQZ6/ESZ6 charts/quotes/status,bounded minute-history backfill,live DBO ingestion/reconciliation,manual Start/Stop/bounded reconnect and disconnected recorded replay are one cohesive work package,with internal testing/fixes rather than repeated small approval/manual-probe requests. Independent review and one consolidated user-operated credential/live acceptance remain final gates. No agent login,persistent credential creation,orders/accounts/trading/PnL,direct fallback,autostart/scheduler,DOM/heatmap,Slice2 migration,commit or push. Honest new bridge identity does not inherit probe or Protocol approval. [Current implementation/checks/limits](STATUS.md#rithmic-integration-package), [manual ownership](RUNBOOK.md#rithmic-owned-connection). Earlier feasibility-only return-to-Slice2 wording describes a superseded next step.
<a id="workspace-slice1-decision"></a>
### Approved Slice 1 and checkpoint - 2026-10-05

User said "yes and yes" at 21:00:25 UTC, Sentinel_4b3443ac592881919815ea493460bffb, to reviewed proof/docs checkpoint and proposed Slice 1 defaults. One local commit 8d9e08700491d878fb5828ebf0b0321f1c8b24c8; no push. Slice 1: real offline primary/comparisons/watchlist on separate route, stable models/views/versioned isolated persistence and non-destructive chart/watch/settings/drawing import; designated-primary future tool context; one main owner/writer, main-close children, saved externals docked. Existing desk/proof/layouts retained. Tools/diagnostic panels/full named migration/default promotion deferred dependency-ordered slices, not blanket feature approval. Implementation commit waits for review/authorization. [Current results/limits](STATUS.md#workspace-slice1), [R08](docs/DASHBOARD_RESEARCH.md#r08). No provider/credential/download/dependency-upgrade/paid/cloud/push scope.

## Current decisions and scope clarifications - 2026-10-05 Central

[STATUS owns current state/backlog](STATUS.md#current-state). [Design](docs/DASHBOARD_DESIGN.md) owns baseline/rules/feature proposals/roadmap/acceptance; [research](docs/DASHBOARD_RESEARCH.md) owns dated sources/raw notes/questions. October 5 approval is documentation/tracking only; candidate implementation/upgrades need separate explicit approval. RUNBOOK owns operations/job registry; avoid copying current status into every document.

Current manual Schwab consumers use only native com.tradedesk.local.schwab/oauth_token and owned modules, with no old namespace/keyring/helper fallback. The pure AuthPlan remains inert; explicit owned bootstrap/renewal CLI exists separately. Original-namespace decisions below are historical context, not current instructions or claims of migration. Hub/offline adapters remain credential/provider-independent. [Acceptance/action-time boundary](STATUS.md#provider-boundary).

<a id="source-provenance"></a>
### Source provenance roles

V2 54bfd8178b4249c6d47d4638c5d31fa783601bdc is adopted fixture/formula provenance; later observed/preserved V2 HEAD is d71f9bf7eefd9cbde8989f553bcc2e2893722a45. V3 provenance remains 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4. Both V2 roles are retained, not an unchanged-current-HEAD claim. Preserved exact commits/minimal sources are not a whole repository or complete Git history.

<a id="time-semantics"></a>
### Dataset-specific replay and completion time

Candle x is minute start. Ordered replay sourceTime uses availableTime when supplied, otherwise start plus interval (src/replay.ts:25). REST capture availability is receipt time; archive start-plus-60 is an artificial navigation clock labelled in engine/history_sample.py, not completion or market receipt. Earlier Phase 3 completed-minute wording is limited to its replay convention, not finality certification of every fixture. Prep requires explicit per-bar completion assertions/full coverage; [design acceptance](docs/DASHBOARD_DESIGN.md#acceptance) states future provider criteria. Prior 390-row measurements are archival OHLC, corrected at [STATUS finality correction](STATUS.md#recorded-finality-correction).

<a id="dependency-decision"></a>
### Chart dependency decision

5.2.0 stays pinned in package/lock with original stack/cache provenance below. Parent official-release research identifies core 5.2.1 (August 12, 2026); separate September plugin publication is not a new core version. [R02](docs/DASHBOARD_RESEARCH.md#r02) retains source/patch findings. [B04](STATUS.md#slice-charts-evaluation) is proposed bounded evaluation, not an approved upgrade/package change.

[Recovery decisions](STATUS.md#preservation-boundary) distinguish accepted bounded review, two inspected C: copies and user-confirmed extra-drive copy. Retention/deletion unresolved; Rithmic SDK/rights review and GitHub deferral remain separate.

<a id="workspace-principle"></a>
> Later proof approval: [the scoped decision below](#dockview-proof-decision) supplements this principle; it does not approve full integration.

### Approved principle - durable extensible full-destination workspace - 2026-10-05 Central

Kevin explicitly approved this architecture direction at 2026-10-05 18:55:29 UTC (13:55:29 Central): design toward the full desk he wants, make cost/complexity tradeoffs transparent, and reduce avoidable repeated redesign, time and usage. Do not silently impose a minimalist or presets-first ceiling on the destination. Incremental delivery is a sequencing choice, not a permanent limit on workspace freedom. This approves the principle and its documentation, not a framework, docking/multi-monitor specification, feature implementation or provider operation. [Discussion/source context R05](docs/DASHBOARD_RESEARCH.md#r05).

Future workspace architecture should separate layout composition from panel behavior and shared data/services; give panels stable instance/type identities and explicit settings/state ownership; persist versioned workspace descriptions; define extension interfaces for panel creation, configuration, data context, lifecycle/disposal and failure reporting. Evaluate accessibility, focus, hidden/removed panel resource handling and restoration failures as part of that interface. Existing trusted same-origin tool code remains unsandboxed; lifecycle/error containment is not a security sandbox. These are design rules to test in an approved implementation, not capabilities claimed for today's wrapper.

Compare approaches against the desired extension cases and disclose up-front implementation cost, maintenance, migration, performance, licensing and possible later rework. Preserve modular seams to reduce rework; do not promise zero redesign or build every future feature immediately. Framework choice, exact docking/tabbing/drag/resize behavior, multi-monitor/window support, persistence/migration detail and tool-panel compatibility are TBD pending requirements and an explicit implementation decision. Layout alternatives are not a permanent binary choice between fixed presets and unlimited flexibility. Grok's five-zone layout is a reference only, not Kevin's proposal or approval. [Design rules/conditional acceptance](docs/DASHBOARD_DESIGN.md#workspace-architecture), [pending requirements discussion](STATUS.md#workspace-requirements).

<a id="dockview-proof-decision"></a>
### Approved bounded offline Dockview proof - 2026-10-05 Central

Kevin approved at 2026-10-05 19:15:23 UTC (14:15:23 Central; Sentinel_78e892a099a081918e70b46b506a7e07), answering proposal Sentinel_cb38140b8e8c8191871d10bfc585f8be. Scope: two existing chart wrappers plus watchlist, docking/tabs/resize/pop-out/return, settings/workspace recovery and mouse/keyboard/lifecycle evaluation using offline saved/replay data, including the free MIT vanilla core dependency. Accepted window rule: main-close closes linked children while preserving the saved workspace. Independent surviving windows are outside this proof.

Exact dockview-core 8.4.0 is selected for the isolated proof only, not full desk integration. Official npm metadata, installed identity/MIT license and lock integrity were inspected. No Enterprise dependency/features, React migration or Lightweight Charts upgrade (5.2.0 retained). Current desk stays on `/`; proof is `/dockview-proof.html`, with independent versioned browser-local storage, Web Lock owner guard and destination-realm chart frames. Saved pop-out intent restores docked until explicitly reopened; no bypass of popup restrictions or automatic missing-monitor recovery is promised. [R07 results/limits](docs/DASHBOARD_RESEARCH.md#r07), [current proof status](STATUS.md#dockview-proof-slice), [operations](RUNBOOK.md#dockview-proof-operations).

No code commit, full integration, provider/credential operations or paid license acceptance is approved. Browser acceptance is partial after transport failure; full-workspace framework selection remains undecided. R06's pending main-close/proof questions are resolved by this approval; its unselected/unapproved statements describe the earlier research checkpoint.


> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Original report below is dated evidence, not current token validity or renewed authorization.

## Current owned Schwab acceptance and stop point - 2026-10-04

User-operated owned bootstrap succeeded at 00:17 UTC; one SPY REST quote parsed at 00:30 UTC (HTTP 200, rowCount 1); explicit manual renewal succeeded at 00:31 UTC with expiresAt 2026-10-04T01:01:07.769632+00:00 and service com.tradedesk.local.schwab. Read-only local validation at 00:32:30.529694 UTC confirmed the saved renewed bundle, exact expiry, client-config binding, access/refresh token presence, verified HTTPS callback and omitted request scope. No values were exposed; socket construction and credential writes were denied. This implementation performed zero provider/refresh calls or credential writes. Evidence is user-quote-result.json, user-renewal-result.json and post-renewal-local-status.json under ignored output/schwab-auth.

Accepted scope: user-operated owned bootstrap, ONE pre-renewal parsed SPY REST quote, explicit user-operated renewal and independent local saved-bundle read/binding verification. No post-renewal quote check, freshness/streaming/market-open/full-session/candle-finality/history/options/new-grant full-capture acceptance. Expiry is an observation, not a future-validity promise. There is no unattended renewal, scheduler, feed, automatic retry or provider dependency in offline startup/export; capture/probe never renew automatically. Current consumers use only project-owned modules and the single native com.tradedesk.local.schwab/oauth_token bundle; no legacy dirs/config/helper/venv/keyring/credential fallback. No old credentials were copied or app permissions changed; the existing app can have Accounts and Trading rights, while this tool issues no account/order requests.

STOP tonight: user is done with terminal steps, and no additional quote, refresh or capture is requested. Later separately scoped work may verify one post-renewal quote and bounded QQQ/SPY history/options/capture, then actual market-open/session/extended-hours/recovery requirements; expiration may require newly authorized manual renewal. Rithmic remains gated on the requested SDK email and license/schema/rights/entitlements review, with Phidias preferred for evaluation. The SDK email does not gate completed Schwab work. Full archive ingestion/depth reconstruction, deferred preservation P3, retention/deletion decisions and unrelated authorizations remain pending; no deletion/push/schedule/provider startup. Separate-drive recovery is user-attested, not independently inspected here. This current summary supersedes earlier unconfigured/pending/expiry checkpoints below, which are historical.


Current Schwab-only work supersedes the earlier SDK-email stop: owned native-Windows bootstrap/manual renewal is implemented and mocked-tested; user-reported bootstrap succeeded and the owned bundle was locally validated at 2026-10-04 00:18:16 UTC; the user-operated one-GET SPY quote parsed with HTTP 200/one row at 00:30 UTC; user-operated manual renewal succeeded at 00:31 UTC and its saved expiry/binding was verified at 00:32:30 UTC; post-renewal quote and broader capture acceptance remain pending. Auth persistence now uses one coherent owned oauth_token bundle; all consumers enforce binding and hidden prompts fail closed. Exact owned target and handoff are in RUNBOOK and docs/SCHWAB_CONNECTION.md. No keyring/legacy environment is needed. User-attested separate-drive backup was not independently inspected here and does not authorize deletion.

- Independent local Git repository at C:\Users\doubl\Projects\TradeDesk. V2/V3 stay in place; no remotes or cutover.
> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). Original adopted pin remains provenance; DECISIONS source-provenance distinguishes later observed/preserved V2 HEAD.

- Pin V2 source to 54bfd8178b4249c6d47d4638c5d31fa783601bdc and V3 source to 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4 (rechecked before implementation).
- package-lock.json derives exact existing package entries, resolved URLs and integrity hashes from V2's lockfile; new-project root metadata/direct pins changed and unused root @types/node/undici-types entries were removed. New npm ci installs from cached archives rather than copying an environment. No vulnerability audit was performed.
- Plain TypeScript/Vite + Lightweight Charts 5.2.0. Pin TypeScript 5.9.3 and Vite 8.0.14 from installed V2 dependency versions; package-lock records transitive versions/integrities. Node baseline 22.16.0.
- The offline hub uses Node standard-library HTTP/file APIs to avoid adding Python/web dependencies. This does not decide the later Python/FastAPI engine architecture.
- Adapt only V2 frontend/chart/chart-host.ts candle/series ownership and disposal patterns into src/chart-host.ts. Rebuild the narrow wrapper; do not copy its label/indicator/workspace dependencies or monolithic chart-page/runner.
- Adapt V2 frontend/indicators/sma.ts arithmetic into src/math.mjs; independently verify explicit expected values. Aggregation/gap logic and replay orchestration are new.
- Adopt V3 named-state/widget lifecycle concepts, not its static registry or conflated every-update path. This phase copies no V3 runtime feed code.
- Recovery uses one normalized historical fixture from a read-only SQLite transaction. Do not copy/checkpoint/initialize an active source database or claim whole-history recovery.
- Recorded fixtures reside under runtime/fixtures; provenance includes source path/table/commit, selection, extraction timestamp and normalized-row hash. Synthetic fixtures are clearly labelled.
- Local catalog manifests declare API version, independent bundle, settings and delivery contract. Refresh loads content-hashed bundles. Trusted same-origin JavaScript is not sandboxed; not a public marketplace.
- Latest replay state is replaceable. Ordered replay bars carry sequence and epoch; seek resets epoch and clients rebuild from history/state. These are minute-bar events, not original trade events.
> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#phase-boundaries). Original no-login statement applied to the initial offline boundary. Separate owned OAuth CLI now exists; hub/offline transport remains credential-independent.

- Runtime lives in this new repository, never the old TradeDesk log directory. No provider dependencies, login commands or live launch flags exist.

Later: external data/AI permission, budgets/retention, live owner handoff and complete-session acceptance still require decisions and authorization.

## Phase 3 offline implementation

Preserved baseline 420e3caa1e8343294df7402c1bd4da90275056e0 and pre-existing Phase 3 extractor/analytics/tests. Extended the narrow existing chart owner and mounted independent Replay instances; retained dynamic trusted tool catalog unchanged. No package/dependency or chart-library change.

Adapted pure GEX/cumulative-strike and approximate profile rules from V2 src/trade_desk/levels/options_levels.py, levels/engine.py and dashboard/volume_profile.py at the pinned source commit; no provider/application imports. Projection investigation inspected levels/ratio_builder.py, dashboard/level_inputs.py and scripts/capture_options_levels.py read-only. Builder uses saved signal/trade quotes; capture records options computation spot separately. Read-only normalized snapshot checks establish all 24 ratios against qqq_spot/nq_last or spy_spot/es_last. Precise quote timestamps/freshness are unknown; no actual one-tick gate claimed.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#phase-boundaries). Phase 3 convention is not universal finality evidence; DECISIONS time-semantics separates REST receipt from artificial archive navigation.

Latest state remains replaceable; ordered minute-bar sourceTime now means completed minute availability. Bar x coordinates stay at start. Withheld linked history has zero visible bars and no options. Source generation protects pending source loads; failed sources retain honest previous identity. Drawings belong to chart/dataset; chart-local pointer/click listeners and every series are disposed. Saved current/named layouts and installed bundles stay under ignored runtime.

## Phase 4 offline boundary and recovery

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). No-loader/disabled-connect claims below belong to the Phase 4 injected offline adapter component. A separate owned manual OAuth/native-storage CLI was added later; this does not enable the hub/recorder/live transport.

The adapter boundary accepts explicitly injected OfflineTransport test doubles and synthetic credential markers only. Provider-shaped mappings and actual async-rithmic 1.6.6 TickerPlant/HistoryPlant request/callback wiring are tested with mocked IO. Live connect/login/background tasks are permanently disabled; no credential loader exists. Rithmic is ticker/history only, following V3 client.py isolation/terminal/redaction principles at 6be0e858; unsupported candles/depth remain false. Schwab market-data/options seams are explicit; no account/order/PnL interfaces. Transport errors expose allowlisted codes, never raw payload/error traces.

Python standard-library SQLite (WAL, synchronous FULL) stores ordered events separately from per-kind replaceable latest state, gaps, checkpoint and health. A bounded in-memory queue is not a durable acknowledgement; commit is. Same ID within explicit provider/session/instrument/kind namespace deduplicates exact semantic retransmissions. Different payloads enter an audit channel with stable fingerprints, excluded from trade totals/latest replay. ID-less events are preserved, including identical values; uncertain overlap is flagged. Explicit finalized bars/corrections become available at max(receipt, source, close); revisions are separate from trades. Unknown aggressor stays unknown. Negative wall latency is unknown/clock skew, never a performance claim.

OS lifetime byte locks use one repository-local runtime/phase4/ownership namespace across stores and trials. SQLite owner rows are advisory, so process exit and owned backup recovery need no process metadata. This coordinates only cooperating new-app processes; legacy owners stay unknown. Restart expands to the oldest unresolved gap within caller bounds. Unresolved gaps prevent complete startup; sequence-covered still leaves source completeness unknown. No automatic contract roll or deletion.

Pure map selection follows V2 data/options_map_window.py and option_universe.py at 54bfd8178: full_45d_80 chart, near2_40 research, near2_10_legacy lineage. NY date-only inclusive 45 calendar days, eligibility before expiry/strike caps, nearest distinct strikes with lower tie. Input lineage/definitions are preserved, requested selection cannot widen observed coverage. Current saved full maps have aggregate rows but no retained normalized contracts; raw recomputation cannot be claimed. Existing saved quote denominator differs from computation spot; exact quote times/OI dates unknown. No one-tick accuracy or expiry midnight-UTC assumption.

## Schwab bounded REST preparation

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Original-namespace use was the historical probe decision. Current consumers use only owned native storage; no migration or old-store fallback implied.

Add a separate finite market-data REST boundary rather than weakening offline transport guards. Only original Credential Manager access token is read in memory for the manual probe; no credential loader enters hub/recorder, no .env/token migration or automatic refresh. Expired auth pauses dependent provider work. REST observations retain unknown finality and source/receipt distinctions; equity extended history is explicitly requested and never clipped by the prep cash calendar. Saturday responses, when authorized auth becomes available, cannot establish streaming/full-session acceptance. Runtime evidence holds sanitized summaries only.

## Owned bounded-history independence

- Store a bounded new-project SQLite sample with original rows, hashed chart bodies and manifest; preserve matching two daily DBN/CSV/conversion files only. No whole archive/environment copy or legacy runtime fallback.
- Keep providers/contracts separate, report equal and conflicting overlap with exact values, count requested-window unobserved minutes without inventing CME closures/completeness.
- Bar persistence is archival observation, never completion. Use an explicitly artificial minute replay navigation clock; original Rithmic received_at and Databento import lineage remain separate metadata. Withhold session/options truth and aggressor/depth inference.
- Ordinary verification uses independent Python/Node/Edge. Source audits require explicit paths; SDK checks are optional with independent installation. Prior source comparisons/provenance remain historical.
> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Original-namespace use was the historical probe decision. Current consumers use only owned native storage; no migration or old-store fallback implied.

- Existing manual Schwab Credential Manager namespace is retained without access/migration. New credential lifecycle/helper preservation and full archive/source preservation remain deletion blockers requiring separately bounded authorization.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). These two named C: copies retain their historical verification facts. User personally verified an additional other-drive copy October 3 at 22:58 UTC; no creation/reverification task remains. Auth/setup clauses below are superseded by the current provider boundary.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. A separately approved other-device/offline backup and independent review remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The owned native credential target is `com.tradedesk.local.schwab/oauth_token`. User bootstrap reported success at 2026-10-04 00:17 UTC, and read-only local validation confirmed its coherent bundle/binding at 00:18:16 UTC with expiry 00:46:50.724023 UTC. No old Credential Manager fallback or keyring dependency remains. The pure AuthPlan still refuses implicit execution; explicit owned bootstrap/renewal is separate. Saved Schwab export remains offline. One user-operated pre-renewal SPY quote and explicit renewal are accepted; post-renewal quote and broader history/options/capture remain pending; this status check made no provider/refresh call or credential write. Expiry was valid only as observed, not a future access guarantee.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

### Preservation decisions and remaining boundaries

- Content-addressed byte objects deduplicate exact equal files only. Retain distinct archive/backup variants even if their time envelopes overlap; never infer equal contents or full coverage from envelopes.
- SQLite backup copies the consistent logical main+WAL view. Owned snapshots use standalone journal mode; original main/WAL bytes were never checkpointed/repaired. Existing WAL rows participate in source counts. Physical SHM/WAL coordination files need not be runtime dependencies.
- Preserve GLBX.MDP3, EQUS.MINI, OPRA.PILLAR and XNAS.ITCH raw/converted artifacts and typed historical, bars, ticks, history cross-check, depth/MBO, options and research stores. V3 preservation contains its actual 126-row NQZ6 trade CSV; no depth history is invented for V3.
- Three exact original Git commit objects and tree inventories plus 107 selected code/schema/planning occurrences retain provenance: V2 current d71f9bf7eefd9cbde8989f553bcc2e2893722a45, adopted 54bfd8178b4249c6d47d4638c5d31fa783601bdc, V3 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4. They are inert reference objects, not a whole repository, complete Git history or runnable copy of the old apps. Nonselected source/history/private configuration still needs an explicit retention decision before any later deletion.
- No credential/config/log/environment copies. Structured credential keys, credential schemas and serialized credential-key patterns are rejected; known credential locations never enter the data selection. These are bounded screens of typed market archives, not an independently certified detector for arbitrary unlabeled secrets.
- Manual Schwab code targets only the new namespace, with no old-store fallback. User-created owned credential bundle and explicit renewal are accepted, with read-only saved binding/expiry verification. The owned AuthPlan helper intentionally has no execution/default transport/storage; authenticated readiness has bounded user-operated quote/renewal evidence; broader provider/live acceptance remains pending.
> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). These two named C: copies retain their historical verification facts. User personally verified an additional other-drive copy October 3 at 22:58 UTC; no creation/reverification task remains. Auth/setup clauses below are superseded by the current provider boundary.

- Both recovery directories are on C:. Same-disk byte duplication is a logical restore boundary, not disk/host-loss protection. Review and a separately approved different-device/offline copy remain deletion blockers.
> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). SDK-email wait applies to Rithmic only. Owned Schwab lifecycle/bounded acceptance exists; new calls remain separately authorized.

- Stop after today's handoff; await the SDK email. Phidias is preferred for future evaluation; actual SDK/rights/entitlements and live/CME acceptance remain unverified.
