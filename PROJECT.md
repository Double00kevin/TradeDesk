<a id="oct10-scope"></a>
## Current project scope and full destination — October 10, 2026 UTC

TradeDesk is an independent local Windows analytical desk. Current connection target is **TradeDesk connected through R|Trader Pro**, using the host's Allow Plugins path, alongside the normal offline desk. It is not a cloud/shared-workspace infrastructure project. No Quantower installation or order test is required for current acceptance. Quantower or Optimus Flow may later provide retail brokerage trading under separate approval; Kevin is considering Optimus and has not committed to purchase. [Current result and next action](STATUS.md#oct10-resume), [operations](RUNBOOK.md#oct10-launch-stop), [source capabilities](docs/PROVIDER_ADAPTERS.md#oct10-source-capabilities).

The accepted full analytical destination remains non-trading Deepcharts Pro + DeepDOM + DeepGamma coverage across **equities, ETFs, futures across venues, options and extensible other assets**. ES/NQ and current fixture classes are examples. The complete [F06–F19 family matrix](docs/DASHBOARD_DESIGN.md#multiasset-plan), [95 behavior checks](docs/DASHBOARD_DESIGN.md#multiasset-behavior-checklist), [39 E01–E39 study records](docs/DASHBOARD_DESIGN.md#proprietary-study-register), [P01–P03 proofs](docs/DASHBOARD_DESIGN.md#multiasset-proof-contracts) and [remaining model/data/workload decisions](docs/DASHBOARD_DESIGN.md#multiasset-open-decisions) remain canonical. Earlier matrices' “current code” columns are dated baselines; use [implemented architecture/UI](docs/DASHBOARD_DESIGN.md#oct10-implemented-architecture) and [slice ledger](STATUS.md#oct10-slices) for delivered work.

The destination includes time/non-time charts, drawings/inspection, conventional and proprietary study equivalents/alerts, footprints/volume/TPO profiles, tape/bubbles, read-only DOM/profiles, heatmap/pull-stack/book speed, MBO-derived studies, options/GEX/classified flow, shared replay/patterns/backtesting, instrument discovery/calendars/rollovers, workspace/themes/presets and later authorized journal imports/observational metrics. Execution/copier/account-changing actions are excluded. Journaling implementation and execution/removal linkage remain deferred/paused. Proprietary targets are retained as comparison inventory: every equivalent must be labelled **our implementation**, with purpose, exact inputs/calculation, independent validation and known differences; insufficient data/specification/validation stays blocked and exact vendor equivalence remains unresolved.

P01 has bounded fixture footprint/execution correctness; P02 has bounded MBP, persistence heatmap and synthetic MBO correctness. Neither is complete production proof; F11/F12 remain partial. P03 options/classified-flow proof remains deferred. Real protocols, rights/entitlements, queue/removal causes, wider studies/profiles/non-time bars, options models, full calendars, large-history/endurance and performance remain separately scoped. The 12-instrument/6-chart/3-child-window workload is a future acceptance target; current three-chart safeguards are temporary, not the permanent product ceiling.

Current authorized work is comprehensive documentation reconciliation only. Existing implementation remains uncommitted. No engineering/runtime/provider/credential/security/process/Git mutation is authorized here. [Backlog owners and triggers](STATUS.md#oct10-backlog) own next gates; no automatic new slice.

> Dated supersession, October 10: earlier scope/approval/next-action sections below are retained unchanged as historical records. In particular, direct Phidias preparation is paused, restoration supersedes its five-file retirement barrier, and Quantower absence does not block the current R|Trader Pro + TradeDesk test.

<a id="phidias-protocol-preparation"></a>
## Current Rithmic scope — independent Phidias Protocol connection preparation — October 9, 2026

**STATUS: PARTIAL.** User selected V2's Phidias data-only R|Protocol path: prepare public Rithmic Paper Trading / rprotocol.rithmic.com:443 / ttdv2_data_only0.1.0 settings independently inside TradeDesk, ticker/history only, no order/account path. [Current result/checks/limits](STATUS.md#phidias-protocol-preparation), [reviewed launch command](RUNBOOK.md#phidias-protocol-preparation). No credentialed execution, subscriptions or hub integration in this slice. V2/V3 remain read-only references; source credentials are not accessed/copied. Normal offline workspace/Schwab/shared infrastructure is unchanged. Previous Test/.NET/SampleOrder preparation is preserved, superseded as the next action, and must not be restarted automatically; pending conformance and historical exceptions remain unresolved.

<a id="rithmic-phase3-preparation"></a>
## Current Rithmic scope — connection-only Phase3 prepared; execution review stop — October 9, 2026

**STATUS: PARTIAL.** User corrected the objective to RAPI's October6 connection/conformance observation. Minimal official-SDK application uses `kehi:TradeDesk.RithmicBridge / 0.1.0`, exact Test/Orangeburg parameters and TradingSystem-only login; no market-data subscriptions, account selection or order APIs. Offline build, safe preview/help and SDK-free checks passed. [Current handoff](STATUS.md#rithmic-phase3-preparation), [commands/configuration/review gates](RUNBOOK.md#rithmic-phase3-preparation). No credentialed run, provider access, protection/network change or notification has occurred. The separate official SampleOrder, archives/retired paths, workspace/Schwab/shared infrastructure and historical exceptions remain preserved.

## Current Rithmic scope — Phase2 offline baseline complete; review stop — October 9, 2026

**STATUS: PARTIAL.** Approved archive was verified before reversible retirement; unchanged official SampleOrder compiled and passed its inspected usage-only path. [Current handoff/checks/limits](STATUS.md#rithmic-baseline-phase2), [commands/rollback/proposed comparison](RUNBOOK.md#rithmic-baseline-phase2). No credentialed/provider/order/network test or security change is authorized. Normal offline workspace, Schwab/shared infrastructure, recordings, layouts and unrelated work remain preserved; outstanding S00/Chrome exceptions stay unresolved. Later `kehi:` conformance and plugin integration are separate gates. Historical Rithmic commands below are not a pending execution queue.

<a id="responsive-workspace-project"></a>
## Current delivery — focused responsive workspace fix — October 9, 2026

**STATUS: PARTIAL.** The two remaining verified usability issues are addressed inside the existing architecture. Defaults reserve usable widths/heights through stacking/tab groups in narrow/short windows; secondary controls and verbose replay/workspace details collapse while source/replay/quality remain visible. Saved/manual workspaces are never forced into this arrangement.175 Node tests,52 browser acceptance groups and actual normal-launch build/serve passed; the existing8740 launcher already serves workspace-DpEZZkJf.js. Reload the browser; no launcher restart needed. [Current handoff](STATUS.md#responsive-workspace-handoff).

Physical monitor placement and a full process restart were not independently tested in this pass. Live-data readiness/conformance remains separate. Earlier S00 preservation and early S01 Chrome-egress exceptions remain unresolved, never PASS.

No providers, credentials, new dependencies, deletions, commits or pushes. Existing calculations/renderers, draggable/resizable panels, independent popouts/dynamic titles and storage/schema contracts are retained. Unrelated uncommitted work is preserved. Stop for review.

<a id="workspace-usability-project"></a>
## Current delivery — focused workspace usability; review stop — October 9, 2026

**STATUS: PARTIAL.** Three authorized issues addressed: panel space/default arrangement, excessive always-open controls/diagnostics and indistinct popout titles. Source/replay/data-quality status remains visible. Desktop default uses chart/footprint above a wide heatmap and side ladder; compact explicit default tabs footprint/heatmap below a chart/ladder split. Existing saved arrangements are not silently rewritten. Contextual titles follow source/instrument/view and include a panel identifier to distinguish duplicates.

175 guarded Node tests/typecheck/build and50 browser checks passed (25 workspace,19 independent heatmap,6 actual pre-change saved-layout/legacy controls). Existing rendering/calculations, movable panels, independent windows and compatible saved layouts retained. [Handoff/evidence/limits](STATUS.md#workspace-usability-handoff); [operation](RUNBOOK.md#workspace-usability-operation).

No providers, credential access, new dependencies, commits or pushes. Rendering engines, calculations, model ownership, movable panels, independent windows, storage keys and v1/v2 saved-layout contracts are retained. Execution/removal linkage remains PAUSED / BACKLOG; live-data readiness/conformance is separate. Physical monitor placement and a full process restart were not independently tested in this run. Earlier S00 preservation and early S01 Chrome egress exceptions remain unresolved, never PASS.

Stop uncommitted for user review. Full non-trading equities/futures/options/extensions roadmap remains intact; no new analytics, capacity expansion or architectural rewrite.

<a id="workspace-integration-project"></a>
## Current delivery — completed views integrated into the normal offline desk — October 9, 2026

**STATUS: PARTIAL.** User authorized normal workspace integration and paused proposed execution/removal linkage in the backlog. Reused the existing chart/footprint/MBP/heatmap/MBO components, Dockview and history clock. New source composition, independent view panels and compatible optional saved preferences/windows make them usable together from one stable offline launch. No material architecture replacement or new analytics. [Current handoff](STATUS.md#workspace-integration-handoff), [design/files](docs/DASHBOARD_DESIGN.md#workspace-integration-design), [operation](RUNBOOK.md#workspace-integration-operation).

Acceptance:175 Node/223 guarded Python/type/build and111 fresh headed browser cases; full owned launcher/hub/browser restart, shared replay, two independent popouts and saved/named restoration. Unrelated uncommitted work retained; no provider/shared-runtime investigation. Physical-monitor, performance, power-loss and production market gates remain open. Combined chart/execution/MBP/MBO examples are independent synthetic data, never inferred linkage.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma roadmap remains equities, futures, options and extensions: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 stay partial. Every proprietary study stays in inventory; independently validated equivalents are our implementations, with exact vendor equivalence unresolved and insufficient data/validation blocked. Real protocols/data/rights/licensing/calendars, queue priority/removal causes, broader DOM/profiles/studies, later non-time bars, P03/gamma, backtesting and journaling remain deferred; journaling implementation stays deferred. ES/NQ and fixture assets are examples. 12 instruments/6 charts/3 child windows is a later acceptance workload; the current three-chart safeguard is temporary.

Permanent exceptions, never PASS: original S00 shared-runtime preservation remains unverified (transient shared ownership-lock acquisition was proven); early S01 Chrome bootstrap/background-egress uncertainty remains unresolved. No retrospective investigation or runtime repair. RAPI corrected unredacted SampleOrder logs were user-sent October 8; response pending; 719145 is historical. No restart or conformance approval implied.

Review stop. Execution/removal linkage is PAUSED / BACKLOG. No next slice, provider/credential/spending/new dependency/trading/journaling/capacity/deletion/commit/push activity. Historical sections below are retained as dated records and do not override this handoff.


<a id="mbo-project-current"></a>
## Current delivery — bounded synthetic MBO identities — October 9, 2026

**STATUS: PARTIAL.** Approved15-file slice shipped offline: exact instrument/stream-qualified order identity/lifecycle, complete fixture images, explicit add/full replace/remove, observed-sequence blocking, retired streams, availability-safe replay and synchronized read-only main/popout order/level panels. Our fixture conventions do not establish Rithmic compatibility, queue priority, exchange arrival, removal causes or market completeness. M01–M10 bounded acceptance passed:172 Node/223 guarded Python, type/build,90 fresh headed browser cases and current source preservation. [Handoff, demo and limits](STATUS.md#mbo-shipped-handoff); [implemented contract](docs/DASHBOARD_DESIGN.md#mbo-shipped-design).

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma scope remains equities, futures, options and extensions: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 remain partial. Real MBO/protocols/queue priority, supported execution/removal attribution, pull-stack/book-speed, wider DOM/profiles/studies, later non-time bars, P03 options/gamma, backtesting and journaling remain on the roadmap; journaling implementation is deferred. Independently validated equivalents are our implementations with purpose/inputs/calculation/validation/differences; exact vendor equivalence stays unresolved and insufficient data/validation stays blocked. Fixture classes and ES/NQ are examples, not scope limits. 12 instruments/6 charts/3 child windows is a later acceptance workload; the current three-chart safeguard is temporary.

Permanent exceptions, never PASS: the original S00 run's shared-runtime preservation remains unverified (transient shared ownership-lock acquisition was proven); early S01 Chrome bootstrap/background-egress uncertainty remains unresolved. Later guarded runs do not resolve either. No retrospective investigation or runtime repair. RAPI corrected unredacted SampleOrder logs were user-sent October 8; response pending; 719145 historical. No provider restart or conformance approval implied.

No provider/credential/spending/dependency/server/workspace-schema/trading/journaling/capacity/deletion activity. Work remains uncommitted. Next proposed explicit fixture linkage proof requires a separately reviewed contract/allowlist/approval. Stop for review before further implementation; historical proposal gates below are superseded only for the delivered bounded MBO slice.


<a id="mbo-planning-scope"></a>
## Current scope — bounded heatmap accepted; synthetic MBO proposal only — October 9

Kevin accepted the bounded heatmap on recorded H01–H12 evidence. [STATUS current handoff](STATUS.md#mbo-proposal-handoff) and [final 15-file MBO proposal](docs/DASHBOARD_DESIGN.md#mbo-final-proposal) own the next review: exact synthetic order identity/lifecycle and level totals on the existing clock, separate from MBP, with no queue/removal-cause inference. No MBO implementation or acceptance yet.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma equities/futures/options/extensions roadmap remains intact: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 stay partial. Queue priority, trade linkage/removal causes, pull-stack/book-speed, broader DOM/profiles/proprietary studies, later non-time bars, P03 options/gamma, production data/rights/licensing/calendar/session and performance/power-loss/physical-monitor acceptance remain deferred. Journaling remains in scope with implementation deferred. Independently validated equivalents remain our implementations with purpose/inputs/calculation/validation/differences; insufficient evidence stays blocked. ES/NQ/fixture classes and the 12 instruments/6 charts/3 windows workload are not product limits; current three-chart safeguard is temporary.

Proposal only: no implementation or test/browser/provider launch, credentials/shared runtime/lock access, new dependencies, spending, feed/session changes, trading, journal implementation, capacity expansion, automatic deletion or other cleanup, commits or pushes. S00 historical shared-runtime preservation exception and early S01 Chrome egress uncertainty remain unresolved, never passed; no investigation/repair. RAPI corrected unredacted SampleOrder logs user-sent October 8; response pending; 719145 historical. Stop for review.


<a id="p02-heatmap-project-delivery"></a>
## Bounded P02 persistence heatmap delivery — October 9, 2026

**STATUS: PARTIAL.** Approved 13-file fixture heatmap slice delivered offline/uncommitted; [STATUS current review handoff](STATUS.md#p02-heatmap-shipped-handoff) owns acceptance, demo, limitations and stop. Earlier proposal-only sections below are historical. Visible exact Bid/Ask availability-time persistence tiles now accompany the synthetic MBP ladder in main/popout charts, with editable bucket seconds/price widths/intensity caps, shared replay clock and explicit unknown/future/unequal-coverage evidence.

The full target remains non-trading Deepcharts Pro + DeepDOM + DeepGamma across equities, futures and options with extensibility beyond them. ES/NQ and four fixture classes are representative tests, not product scope limits. All 95 behaviour checks, 39 proprietary study records and P01–P03 remain intact; P02/F11/F12 are still partial. This is our exact fixture observation-persistence calculation, not Deepcharts equivalence, complete exchange liquidity, execution/removal-cause analysis or production ingestion.

Final bounded evidence: 162 guarded Node/223 Python tests, type/build, 19 heatmap/19 ladder/17 footprint/15 legacy fresh browser cases; current source preservation and tested owned demo. [Calculation/coverage/settings](docs/DASHBOARD_DESIGN.md#p02-heatmap-shipped-design), [evidence](docs/DASHBOARD_RESEARCH.md#p02-heatmap-evidence). Every proprietary feature remains in inventory; equivalents need purpose/inputs/calculation/validation/differences, independently validated acceptance, exact vendor equivalence unresolved and insufficient data/validation blocked.

Retain MBO/queues, trade linkage/removal causes, pull-stack/book-speed, full DOM/profiles/studies, non-time bars, P03 options/gamma, journaling (implementation deferred), data/rights/licensing, calendars/session coverage and 12 instruments/6 charts/3 windows performance/power-loss/physical-monitor acceptance on the roadmap. Current three-chart/4096-side-cell fixture safeguards are temporary implementation bounds. No new spending; existing feeds only until concrete options/costs approved; personal use eligibility still needs verification. [Next proposed synthetic MBO first slice](docs/DASHBOARD_DESIGN.md#p02-next-proposed-slice) is unapproved; stop for review.

S00 original shared-runtime preservation exception and early S01 Chrome egress uncertainty remain unverified, never passed. No repair or retrospective investigation. RAPI user-sent corrected unredacted SampleOrder logs October8, awaiting response. No providers/credentials/purchases/dependencies/feed/session changes/trading/journal implementation/capacity expansion/deletion/commit/push in this slice.


<a id="p02-heatmap-planning-scope"></a>
## Current planning scope — finalized P02 persistence heatmap; no implementation authorization

Kevin requested a final concrete proposal for the existing P02 follow-up. [Final design](docs/DASHBOARD_DESIGN.md#p02-heatmap-final-proposal) and [STATUS gate](STATUS.md#p02-heatmap-proposal-handoff) own exact conventions, worked example, 13-file allowlist and 12 acceptance gates. Only five existing planning documents changed now; all runtime/code remain as delivered for S03. No new acceptance of that slice is inferred.

Recommend an availability-time observed-depth persistence heatmap: exact quantity-duration and coverage, mean-known colour, explicit missing/future pattern, bid/ask separate, fixed per-instrument scale and full-prefix replay rebuilding. Explicit synthetic price/capture coverage is required; no assumption that limited real MBP is complete. Units/widths/seconds/scale are fixture choices; our implementation must not claim vendor equivalence.

Full Deepcharts Pro + DeepDOM + DeepGamma non-trading equities/futures/options/extensions direction, 95 behavior checks/39 study records/P01–P03 retained. Every proprietary target remains inventoried with data/formula/validation/difference requirements; insufficient evidence blocks completion. MBP heatmap prototype will not complete all P02/F11/F12, MBO or production performance/rights. Journal remains in scope with implementation deferred; existing feeds/no new spending and unverified personal licensing defaults retained.

No providers, credentials, new dependencies, purchases, trading, capacity expansion, automatic deletion, runtime repair, commits or pushes. S00 and early Chrome exceptions never passed. RAPI corrected logs sent October 8, response pending. Implementation requires explicit approval of the finalized allowlist.


<a id="s03-current-scope"></a>
## Current scope — bounded S03/P02 synthetic MBP shipped; review stop — October 8

Kevin accepted S02 and approved the documented first S03/P02 slice/allowlist. [STATUS](STATUS.md#s03-handoff) owns current authorization, verification, demo and stop. S00 historical preservation and early S01 Chrome-egress exceptions remain explicit and never passed; no repair/investigation authorized.

S03 adds exact fixture MBP images and absolute level updates, contiguous per-instrument/stream sequences, gap/reset/conflict invalidation, independent replay/checkpoint expectations and a visible synchronized main/popout ladder. Our implementation, not Deepcharts equivalence or exchange acceptance. Raw numeric strings remain exact. Authoritative images restore blocked ladders; unknown depth remains unknown. This is the first bounded MBP slice, not full P02/DOM/heatmap completion.

Full Deepcharts Pro + DeepDOM + DeepGamma non-trading coverage across equities, futures, options and extensions remains the direction. All 95 behavior checks/39 proprietary and conventional study records/P01–P03 remain retained; insufficient inputs/validation stay blocked. ES/NQ and four synthetic identities are examples, not scope limits; current chart safeguard and 12/6/3 acceptance workload are not permanent limits. Journal implementation deferred, personal licensing eligibility unverified, existing feeds/no new spending defaults retained.

No providers, credentials, purchases, feed/session changes, proprietary calculations, trading, new dependencies, capacity expansion, automatic deletion, commits or pushes. RAPI corrected logs user-sent October 8; response pending. S03 is uncommitted and stopped for review. [Remaining gates/next proposed P02 tile slice](docs/DASHBOARD_DESIGN.md#s03-shipped-design) require separate approval.


<a id="s02-current-scope"></a>
## Current scope — bounded S02/P01 fixture footprint shipped; review stop — October 8

Kevin accepted bounded functional S01 while retaining S00 historical preservation and early Chrome background-egress exceptions. Neither becomes a passed preservation claim. He approved the exact S02/P01 first-slice allowlist; [STATUS handoff](STATUS.md#s02-handoff) owns delivery, evidence, demo and current authorization.

S02 adds exact execution-derived time-bar OHLCV and price-bin buy/sell/unknown quantities, revisioned execution images and a visible synchronized fixture footprint. Our implementation; no exact Deepcharts-equivalence or exchange/classification/finality claim. Source values remain exact strings and unknown side is never invented. This is bounded fixture mathematical acceptance, not completion of all P01/F06/F09 behavior.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma direction across equities, futures, options and extension classes, all 95 behavior checks/39 study records and P01–P03 remain retained. Non-time algorithms, advanced footprint/proprietary studies and wider workload/performance belong to later slices. Every proprietary target remains in inventory; insufficient inputs/validation remain blocked. Personal use/licensing eligibility and no new data spending remain current defaults; journal implementation remains deferred.

No provider, credential, purchase, feed/session, trading, capacity or deletion activity. RAPI corrected unredacted logs sent October 8; response pending. S02 remains uncommitted; review required before the [next proposed S03/P02 slice](docs/DASHBOARD_DESIGN.md#s02-shipped-design). Historical uncertainty, performance, power-loss and physical-monitor gates stay open.


<a id="s01-current-scope"></a>
## Current scope — S01 offline history/replay shipped; review stop — October 8

Kevin accepted functional S00 with its **permanent historical preservation exception**; original shared-runtime preservation remains unverified, never passed. No runtime repair or new S00 investigation. Kevin approved S01's documented allowlist; [STATUS handoff](STATUS.md#s01-handoff) owns shipped behavior, acceptance, the visible demo command and the review stop.

S01 adds immutable fixture history/commit/checkpoint storage, ordered events/corrections versus latest state, availability-safe deterministic replay and a main-workspace clock shared across chart frames/popouts. Equity/future/option/extension fixtures are samples, not scope limits. Combined installed/fixture reference and calendar hashes plus the schema hash are pinned at fixture initialization; market coverage remains unknown. Legacy desk/model/tool/source/layout behavior remains available separately.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma multi-asset scope, all 95 behavior checks/39 study records and P01–P03 remain retained. Proprietary equivalents stay our implementations, exact vendor equivalence unresolved and insufficient data/validation blocked. Journaling implementation, providers, spending, trading, capacity expansion and deletion remain excluded.

S01 is uncommitted and stopped for review. [Next proposal](docs/DASHBOARD_DESIGN.md#s01-shipped-design) is a bounded P01 fixture-mathematics slice, not S02 authorization. Corrected unredacted SampleOrder logs user-sent October 8; RAPI response pending. No provider restart or shared ownership-state change.

<a id="s00-closeout-scope"></a>
## Current scope — S00 technical review complete; exception acceptance pending — October 8

The [closeout record](STATUS.md#s00-closeout-review) supersedes the earlier S00 outcome below. The first Python attempt **did acquire the shared Rithmic OS ownership lock in a child**; exact historical runtime preservation cannot be reconstructed. The strengthened approved S00 harness now confines parent and descendant test IO, with passing regressions. No shared runtime repair was performed. S00 closure awaits Kevin's explicit disposition of that permanent exception; S01 remains unapproved.

Full multi-asset/non-trading coverage, 95 behavior checks, 39 study records and P01–P03 remain retained. Proprietary equivalents are our implementations; exact Deepcharts equivalence remains unresolved and insufficient data/validation stays blocked. Representative instruments and the current three-chart safeguard do not define product limits. Journaling stays deferred. Existing feeds/no new spending and personal-use licensing verification remain constraints.

Corrected, unredacted SampleOrder logs were user-sent October8; RAPI response pending. No provider, credential, feed/session, lock removal, automatic deletion, commit or push activity is authorized by this review. [S01 proposal](docs/DASHBOARD_DESIGN.md#s01-bounded-proposal) is for review only.

<a id="s00-approved-scope"></a>
## Current scope — bounded offline S00 implemented, review pending — October 8

Kevin approved S00’s listed allowlist and eight acceptance gates. Shared generic instrument/evidence contracts, exact numeric utilities, bounded UTC calendars, offline search and chart inspectors are implemented. [STATUS outcome](STATUS.md#s00-offline-outcome) owns actual tests, the initial Python isolation exception and current review stop; [design](docs/DASHBOARD_DESIGN.md#s00-implemented-behavior) owns implementation behavior. Earlier S00-unapproved/planning-only statements below are historical for this slice.

The full equities/futures/options and extension-class non-trading destination and every proprietary study remain in scope. Twelve instruments/six charts/three children are an initial acceptance workload, not ceilings; the current three-chart safeguard is retained, not newly adopted as a product limit. No wider capacity or complete market coverage has been certified. Existing feeds/no new spending and personal-use licensing eligibility remain constraints; journal implementation stays deferred.

RAPI: corrected unredacted official SampleOrder logs user-sent October8, awaiting response. No provider/operator action follows S00. Next candidate is a separately approved S01 history/shared-clock proposal; stop now for S00 review. Original uncommitted work is preserved outside approved edits; [STATUS](STATUS.md#s00-offline-outcome) states the precise runtime-lock preservation uncertainty rather than claiming blanket preservation.

<a id="oct8-s00-scope"></a>
## October 8 selected defaults and S00 review scope

Kevin selected existing feeds with **no new data spending until specific options/costs are presented and separately approved**; intended personal use with licensing eligibility still unverified; twelve instruments, six charts and three child windows as the initial acceptance workload, not product limits; journaling stays in scope with implementation deferred. This does not approve other engineering defaults or S00 implementation.

Current work is the [concrete offline S00 proposal](docs/DASHBOARD_DESIGN.md#s00-implementation-proposal), covering shared instrument/contract metadata, exact unit/display utilities, bounded calendars and inspection with explicit source/fixture/unknown states. Full multi-asset non-trading direction and retained proprietary inventory are unchanged. Existing provider limits and chart safeguards remain current functionality until separately approved expansion.

[October 8 RAPI stop](STATUS.md#oct8-rapi-stop) supersedes historical next-run/redaction/send-pending wording: Kevin reports the corrected unredacted official SampleOrder log sent October8; response awaited, no rerun/restart/new transmission. Planning/documentation only, preserve uncommitted work; no code/dependency/security/provider/account changes, purchases, deletion policy, commit or push. Stop for S00 approval.

<a id="engineering-plan-scope"></a>
## Current planning review scope - October7 detailed engineering recommendations

The user's repo-scoped pasted request authorizes continuing planning/documentation in the five existing governing/design/research files. Full multi-asset Deepcharts Pro + DeepDOM + DeepGamma Institutional **non-trading** destination remains unchanged; representative instruments and workload are acceptance samples, never hardcoded product limits. [Engineering defaults and delivery gates](docs/DASHBOARD_DESIGN.md#engineering-defaults) are **proposed for review**, not approved design or implementation. [Research reconciliation](docs/DASHBOARD_RESEARCH.md#r11-engineering-evidence) owns primary evidence, cost/package distinctions and unknowns; existing feature/study IDs remain specification owners.

Approved: broad scope, preserved work, planning-only activity, existing bounded workspace decisions and [independently validated equivalent policy](DECISIONS.md#proprietary-equivalents). Proposed: instrument registry, shared event/history/analytics/replay contracts, optional specialist rendering, workspace defaults, market samples, workload/retention targets and complete implementation slices. Blocked: insufficient rights/data/models/validation, current conformance and separately approved imports. Future Schwab trading may be added behind a separate execution/authorization boundary; no broker/order module is built or authorized now.

No application/dependency/security/credential/provider changes, account/trading-history access, restart, deletion, commit or push. [STATUS RAPI continuity](STATUS.md#oct7-continuity) remains the action-time stopping point. Stop for user review of concrete recommendations and later bounded implementation approval.

<a id="multiasset-scope"></a>
## Accepted analytical destination; planning only - October 7

Kevin accepted a full multi-asset analytical desk: equities, futures across exchanges, options and extension to other asset classes, targeting entire non-trading feature coverage of Deepcharts Pro + DeepDOM + DeepGamma Institutional. ES/NQ are test representatives, not architectural limits. Execution/copier/account-changing risk controls excluded; future Schwab trading is an idea only. Account-derived journal/risk analysis requires separately approved inputs. Exact proprietary equivalence and data rights remain unresolved.

Accepted scope is distinct from [proposed architecture/features/proofs](docs/DASHBOARD_DESIGN.md#multiasset-plan), supported by [dated R11 research](docs/DASHBOARD_RESEARCH.md#r11). This slice authorizes existing-Markdown planning only, not implementation/redesign, dependencies/purchases, provider/credential/log access, restart, commit or push. [Current operations](STATUS.md#oct7-continuity) remain unchanged; existing bounded instrument/capacity limits are implementation facts to extend, not product ceilings.

## Latest scope pointer - October 7, 2026

[STATUS latest continuity](STATUS.md#oct7-continuity) supersedes older pending-capture/review/awaiting-reply wording. Diagnostic findings and vendor correspondence are recorded in [provider evidence](docs/PROVIDER_ADAPTERS.md#oct7-diagnostic-evidence). Current authorized work is existing-Markdown reconciliation only, uncommitted for independent review. Sanitized-copy preparation subsequently approved October7; consult STATUS for review result. Kevin personally sent the correction with an attachment October7 16:11:44UTC; provider response pending. Further agent transmission remains unauthorized. normal recorder stopped719145, Slice3 unapproved.

> Historical record through October6; superseded for current actions by [latest continuity](STATUS.md#oct7-continuity). Earlier pending capture/review/reply wording and commands preserve their dated context and confer no new authorization.

# Current conformance preparation supplement

Latest user-operated Test attempt failed before TS LoginComplete; root cause remains unproven. Sanitized lifecycle diagnostics are prepared offline and await focused review before any retry. No connected notification or conformance approval is justified. [Actual result and checks](STATUS.md#rithmic-conformance-preparation).

October6 RAPI setup request received; bridge identity prepared as `kehi:TradeDesk.RithmicBridge` / `0.1.0`. User clarified the explicit Test instruction; official SDK/Test parameters establish a separate TS-only idle session, now prepared offline with finite foreground lifetime/stop. Conformance approval and user Test login remain pending; no agent provider action or Slice3 authorization follows. See [current preparation](STATUS.md#rithmic-conformance-preparation).

# TradeDesk

## Current documentation stop point - 2026-10-06

[STATUS current stop point](STATUS.md#current-stop-point) owns completed reviewed checkpoints aca9314e38b258a782677299ecfe58f7dedb3ecd and e29764b0834c811a4cdc6a7662d1ce21d6100ce5, bounded acceptance, limitations and next action. Normal operation remains offline/recorded. Actual Rithmic is stopped at719145 awaiting [conformance response](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-correspondence); SDK delivery and technical acceptance are complete. The October 6 14:42 UTC approval covers documentation reconciliation only, without a new commit, push, provider restart or Slice 3/default-route promotion.

> Historical/superseded: the chronological records below preserve original approvals, evidence and pending-review/checkpoint/SDK-wait wording. The linked current stop point supersedes those pending actions. Historical provider acceptance grants no renewed credential/provider authorization; operational commands remain references requiring separate action-time authorization.

<a id="current-scope"></a>
## Current scope - 2026-10-05 Central

Latest scope supplement - 2026-10-06: Kevin approved [Slice 2](DECISIONS.md#workspace-slice2-decision) at 04:04 UTC: movable runtime tool instances/read-only diagnostics and named workspace saving on the existing Dockview route, with designated-primary context, versioned migration and isolated acceptance. [STATUS](STATUS.md#workspace-slice2) owns outcome/evidence/limits. Older Slice 2 deferred/held passages below are history. No default-route promotion, Slice 3/report migration, provider restart, credentials, trading/account action, deletion, commit or push. Existing legacy runtime named layouts and user Chrome storage remain independent of acceptance profiles.

Current Slice2 supplement: user manual second-popout replacement report at14:01 is reproduced and corrected within the approved slice; active/tab/iframe selection drives toolbar target, distinct children remain independent, repeated requests focus an existing child. Native two/three-window verification passed offline; focused review and user recheck are next. Rithmic conformance remains explicitly pending and actual recording stays stopped; no new live acceptance/authorization follows this UI correction.

Final Slice2 supplement: focused review and bounded actual Chrome8757 UI acceptance are complete at14:21–14:27 UTC, with named arrangement/interval/tool-setting round trips, three mixed pop-outs and exact original storage restoration. [Final STATUS](STATUS.md#workspace-slice2) distinguishes this from synthetic checks and retains stress/mixed-DPI/exhaustive-focus limits. User explicitly approved one local Slice2 checkpoint at14:27:43 UTC (Sentinel_c24ce54fbf7c8191b687d99a0b640020), covering reviewed implementation/tests/docs only; excludes runtime/artifacts/secrets/vendor SDK. Older review/recheck/commit-pending wording is history. No push/provider action follows. Rithmic remains stopped719145 with conformance pending.

Current checkpoint supplement - 2026-10-06: bounded actual Rithmic live charts/quotes/history/MBO, manual Stop and recorded reopening accepted; final diagnostic fix independently accepted02:56,181Python tests passed. User approved one local checkpoint at03:59:18 (Sentinel_4d1abe95323c8191a70df585f00024e0), covering reviewed integration/probes/tests/docs only. [Final evidence/remaining limits](STATUS.md#rithmic-integration-package). Earlier awaiting-review/live-run/no-commit statements below are historical; no push, provider restart, credentials, deletion or Slice2 implementation follows this checkpoint.

Latest scope supplement:user approved one actual Rithmic shared-host integration package at2026-10-05 23:30:56 UTC, to finish before workspace Slice2. [Decision](DECISIONS.md#rithmic-integration-decision), [current implementation/offline checks/review boundary](STATUS.md#rithmic-integration-package). Own net472 bridge,existing recorder,live NQZ6/ESZ6 candles/quotes/status,bounded history and live DBO reconciliation/manual lifecycle are implemented for independent review; integrated provider acceptance awaits a consolidated user-operated run. No agent credential/provider action,persistent credentials,orders/accounts,trading/PnL,direct fallback,scheduler,Slice2 migration,commit or push. Earlier offline-only/package-wait/return-to-Slice2 passages retain their historical scope.

Later approval: [Slice 1/checkpoint](DECISIONS.md#workspace-slice1-decision) at 21:00:25 UTC; local checkpoint 8d9e087, isolated `/workspace.html` implemented with [bounded checks/current review stop](STATUS.md#workspace-slice1). `/` and proof stay available; tool/diagnostic panels/full named migration/default promotion deferred. No implementation commit/provider/credential/remote scope. Rithmic email arrived; [package/plugin compatibility and rights review](STATUS.md#provider-boundary) replaces earlier email wait, without package download/validation here.

Later scope supplement: user separately approved the [bounded offline Dockview proof](DECISIONS.md#dockview-proof-decision), including free core dependency and main-close window rule. The isolated proof has [partial acceptance/current next action](STATUS.md#dockview-proof-slice). Docs-only/read-only-resume wording below describes the preceding documentation slice; full integration/provider/credential/remote/code-commit work remains outside proof approval.

[STATUS is the single current state/backlog](STATUS.md#current-state). The original Phases 0-2 heading below also described later Phase 3 features; use [the milestone matrix](STATUS.md#phase-boundaries): 0-2 offline chart/tool lifecycle, 3 comparisons/analytics/drawings/watchlist/layouts, 4 offline adapters/recorder/simulated recovery/diagnostics. Completion is bounded offline acceptance, not provider/session/live certification. [DASHBOARD_DESIGN](docs/DASHBOARD_DESIGN.md) owns baseline/rules/features/roadmap/acceptance; [DASHBOARD_RESEARCH](docs/DASHBOARD_RESEARCH.md) owns sources/raw brainstorming/questions.

October 5 approval permits documentation reconciliation/two new dashboard docs and future-slice tracking only. [Provider boundary](STATUS.md#provider-boundary) distinguishes accepted bootstrap/pre-renewal quote/manual renewal from pending broader checks. [Backup/review state](STATUS.md#preservation-boundary) accepts the personally verified additional-drive copy. Rithmic SDK wait remains; GitHub deferred. Preserved archives are not bulk chart ingestion. No code/provider/credential/server/push/deletion/commit action in this slice.

Current resume: independent read-only documentation review, then user review. Each [backlog slice](STATUS.md#current-backlog), provider verification, archive intake and retention/deletion decision needs explicit scoped approval. Historical resume checklist below is not a command queue.


> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Original report below is dated evidence, not current token validity or renewed authorization.

## Current owned Schwab acceptance and stop point - 2026-10-04

User-operated owned bootstrap succeeded at 00:17 UTC; one SPY REST quote parsed at 00:30 UTC (HTTP 200, rowCount 1); explicit manual renewal succeeded at 00:31 UTC with expiresAt 2026-10-04T01:01:07.769632+00:00 and service com.tradedesk.local.schwab. Read-only local validation at 00:32:30.529694 UTC confirmed the saved renewed bundle, exact expiry, client-config binding, access/refresh token presence, verified HTTPS callback and omitted request scope. No values were exposed; socket construction and credential writes were denied. This implementation performed zero provider/refresh calls or credential writes. Evidence is user-quote-result.json, user-renewal-result.json and post-renewal-local-status.json under ignored output/schwab-auth.

Accepted scope: user-operated owned bootstrap, ONE pre-renewal parsed SPY REST quote, explicit user-operated renewal and independent local saved-bundle read/binding verification. No post-renewal quote check, freshness/streaming/market-open/full-session/candle-finality/history/options/new-grant full-capture acceptance. Expiry is an observation, not a future-validity promise. There is no unattended renewal, scheduler, feed, automatic retry or provider dependency in offline startup/export; capture/probe never renew automatically. Current consumers use only project-owned modules and the single native com.tradedesk.local.schwab/oauth_token bundle; no legacy dirs/config/helper/venv/keyring/credential fallback. No old credentials were copied or app permissions changed; the existing app can have Accounts and Trading rights, while this tool issues no account/order requests.

STOP tonight: user is done with terminal steps, and no additional quote, refresh or capture is requested. Later separately scoped work may verify one post-renewal quote and bounded QQQ/SPY history/options/capture, then actual market-open/session/extended-hours/recovery requirements; expiration may require newly authorized manual renewal. Rithmic remains gated on the requested SDK email and license/schema/rights/entitlements review, with Phidias preferred for evaluation. The SDK email does not gate completed Schwab work. Full archive ingestion/depth reconstruction, deferred preservation P3, retention/deletion decisions and unrelated authorizations remain pending; no deletion/push/schedule/provider startup. Separate-drive recovery is user-attested, not independently inspected here. This current summary supersedes earlier unconfigured/pending/expiry checkpoints below, which are historical.


Current Schwab-only work supersedes the earlier SDK-email stop: owned native-Windows bootstrap/manual renewal is implemented and mocked-tested; user-reported bootstrap succeeded and the owned bundle was locally validated at 2026-10-04 00:18:16 UTC; the user-operated one-GET SPY quote parsed with HTTP 200/one row at 00:30 UTC; user-operated manual renewal succeeded at 00:31 UTC and its saved expiry/binding was verified at 00:32:30 UTC; post-renewal quote and broader capture acceptance remain pending. Auth persistence now uses one coherent owned oauth_token bundle; all consumers enforce binding and hidden prompts fail closed. Exact owned target and handoff are in RUNBOOK and docs/SCHWAB_CONNECTION.md. No keyring/legacy environment is needed. User-attested separate-drive backup was not independently inspected here and does not authorize deletion.

Local Windows data-only desk combining charts and independently installed tools.
This new scope explicitly includes candles; V3's companion-only/no-candles boundary does not carry over.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#phase-boundaries). Original heading groups later Phase 3 features under Phases 0-2; the replacement separates implementation from acceptance.

## Approved current release: Phases 0–2

An offline primary chart plus up to two independent comparison charts for recorded NQ, ES, QQQ and SPY, minute-bar replay, source/time/quality and gaps, timeframe OHLCV/SMA 10, saved GEX/options and ETF-to-futures projections, approximate volume profile/session levels, honest known/unknown delta-CVD, scoped persistent horizontal/trend drawings, configurable watchlist and named local layouts. Trusted local tool catalog; independently build/install/configure/update/remove/rollback a session-summary tool without rebuilding the host or restarting its hub. Source repositories and operating feeds remain untouched.

Finished means the offline fixture can recover consistently, deterministic expectations pass, Windows browser interactions pass, and the independent tool milestone has measured host-build and process evidence. A small recorded slice is not a full recorded session or tick replay.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#phase-boundaries). Chart/layout/watchlist portions below are now implemented offline. Full-session/provider ownership/cutover and unimplemented confluence remain separate future scope.

## Later combined first usable release

Two or three NQ/ES/equity charts, GEX/options overlays, watchlist/confluence, persisted layouts, honest freshness and verdicts; independently installed tools; one owner per provider; full cash-session acceptance and authorized rollback/cutover.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This initial release exclusion list predates separately authorized historical Schwab calls. October 5 approval is docs only; current operational gates remain in STATUS.

## Outside this approval

Live provider access, credential access, feed launch/stop/cutover, scheduled tasks, remote Git operations, paid services, cloud transmission, bulk operational ingestion (archive preservation is separately approved below). Trade-at-price profile, footprint/TPO/DOM/depth history and AI follow later. Current profile is approximate OHLCV allocation. No trading, order routing, or account modification.

Phase 4 adds provider-schema adapters with injected offline IO and mocked actual Rithmic SDK wiring, a standalone durable ordered recorder/reprocessor, simulated recovery, current options-map definition/recorded-evidence audit and read-only diagnostics. Live transports remain disabled. No credential/provider/ownership handoff authorization is included.

Approved offline consolidation: deterministic manual prep -> local session-review JSON/Markdown, bounded verified cash calendar, one ownership registry in RUNBOOK. Legacy operation is not a prerequisite; preserve source/data. Live and automated/cloud reporting remain disabled.

## Separately authorized connection preparation — 2026-10-03

User approved bounded Schwab REST market-data calls using existing operational authentication and independent adapter/test preparation. This is a finite manual tool, not live hub/feed deployment. All account/order/trading paths, Rithmic, schedules/services, subscriptions, cloud publication and remote Git remain outside scope. Credential refresh/persistence/new grants/migration require action-time operator approval. Finite REST observations were captured in earlier separately authorized slices; no provider calls occurred in preservation. New-app bootstrap is user-reported complete and its owned bundle is locally validated; one pre-renewal SPY quote and manual renewal are user-operated accepted, broader REST/capture remains pending and there is no legacy namespace fallback. Full equity extended hours through 19:00 Central and full futures overnight are requirements, independent of the cash-reference prep calendar.

## Authorized bounded historical sample - 2026-10-03

One owned NQZ6/ESZ6 September 23-24 archival sample is now separately stored/replayed in TradeDesk. Separate Databento cash/Rithmic overnight observations, source hashes/commit, raw DBN/CSV lineage, overlap/conflicts and explicit missing periods; completion/session/depth truth withheld. No bulk migration, auth/provider calls or legacy deletion authorization. Ordinary startup/export is independent of old directories/environments. docs/HISTORY_SAMPLE.md records runnable instructions, guarded acceptance and remaining full-data/auth preservation blockers.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). These two named C: copies retain their historical verification facts. User personally verified an additional other-drive copy October 3 at 22:58 UTC; no creation/reverification task remains. Auth/setup clauses below are superseded by the current provider boundary.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. A separately approved other-device/offline backup and independent review remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The owned native credential target is `com.tradedesk.local.schwab/oauth_token`. User bootstrap reported success at 2026-10-04 00:17 UTC, and read-only local validation confirmed its coherent bundle/binding at 00:18:16 UTC with expiry 00:46:50.724023 UTC. No old Credential Manager fallback or keyring dependency remains. The pure AuthPlan still refuses implicit execution; explicit owned bootstrap/renewal is separate. Saved Schwab export remains offline. One user-operated pre-renewal SPY quote and explicit renewal are accepted; post-renewal quote and broader history/options/capture remain pending; this status check made no provider/refresh call or credential write. Expiry was valid only as observed, not a future access guarantee.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

### Next resume checklist

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). Bounded preservation review already accepted; retain originals and resolve remaining retention/deletion-policy questions separately.

1. Complete independent review of the preservation manifest, WAL-aware snapshots, restore checks, code and documentation; retain originals meanwhile.
2. Wait for the Rithmic SDK email; inspect license/redistribution rights, supported depth/history/MBO schemas and data-only isolation. Evaluate the user's preferred Phidias route without assuming availability or entitlements.
> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). User personally verified the extra-drive copy at October 3 22:58 UTC; do not repeat its creation or demand reverification.

3. Decide a different-device/offline recovery destination and explicitly approve its copy; today's C: recovery directory is not disaster protection.
> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Owned namespace/native storage/bootstrap/quote/manual renewal now have bounded acceptance. No keyring prerequisite or repeated setup is prescribed; future calls/renewal remain separately authorized.

4. If Schwab access is needed, approve a bounded new-app setup: identify registered client/redirect/scopes, independently install keyring if necessary, decide credential namespace/lifecycle and explicitly authorize secret read/copy/new grant/refresh/persistence. Implement/review IO before any action-time auth call. No such approval or migration occurred today.
5. Review any further chart ingestion separately by contract, schema, timestamp/units, finality, overlap/conflicts and source completeness. Preserved depth/MBO rows do not automatically enable a DOM or prove a complete session.
6. Only after preservation/auth/source exclusions and independent review are resolved may the user decide separately about legacy deletion. No deletion step is scheduled or automatic.
