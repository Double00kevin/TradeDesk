<a id="oct10-implemented-architecture"></a>
## Actual architecture and visible panels — October 10, 2026 UTC

[Current scope](../PROJECT.md#oct10-scope), [delivered slices/boundaries](../STATUS.md#oct10-slices), [source capabilities](PROVIDER_ADAPTERS.md#oct10-source-capabilities) and [current operations](../RUNBOOK.md#oct10-launch-stop) own their respective claims. This is a code-inspected map, not new runtime acceptance.

| Component | Actual responsibility |
|---|---|
| scripts/start-workspace.mjs / server/hub.mjs | Foreground127.0.0.1 UI hub; optional frontend build; explicit offline/shared selection, safe occupied-port refusal, local datasets/catalog/layout/instrument/history/status APIs. Hub owns no provider credentials or SDK login. |
| scripts/rithmic_bridge/Worker.cs | Official13.7 SDK plugin MD/IH login, trades/BBO subscriptions, aggregator-gated DBO/image and minute history, normalized private stdio, cleanup. Empty TS/PnL; no account/order-submission API. |
| scripts/rithmic_connection.py | User-only foreground RUN/hidden credentials, binary readiness, private IPC, exact child ownership, bounded reconnect/stop and diagnostics. No implicit credential persistence/direct data fallback/scheduler. |
| engine/recording.py / engine/rithmic_live.py | Transactional ordered SQLite observations/gaps/checkpoint/owner plus separate latest projections, bars/books/quotes/history/status and atomic snapshot publication. Live callback local ordinal is not exchange priority. |
| server/rithmic-live.mjs / src/live-connection.mjs | Validated report,5-second stale-publication invalidation, bounded ordered tail/reset, owner-token stop request and disposed-safe client polling. Full audit remains SQLite; reset snapshot is not replayed trades. |
| server/history-store.mjs / src/history-contracts.mjs / history-reducer.mjs | Separate bounded fixture immutable journal/commits/checkpoints/manifests and availability-aware deterministic projections; explicit corruption/base recovery. Not the production SDK ingestion bridge. |
| server/workspace-fixture.mjs | Combines existing chart/footprint/MBP/heatmap/MBO synthetic packs into qualified receipts without asserting execution/book linkage. |
| src/instruments.mjs / instrument-calendar.mjs / config/instruments | Generic instrument qualification/exact decimal/tick/quantity and bounded calendar metadata. Unsupported market coverage remains explicit. |
| src/workspace.ts / workspace-model.ts / workspace-schema.mjs / workspace-library.mjs | Main model/clock ownership, independent source/instrument/view panels, Dockview actions, strict compatible saved layouts and named library, explicit saved popout reopening. |
| src/workspace-panel.ts / workspace-popout.ts / workspace-views.mjs | Chart/analysis mounts and capabilities, source-aware contextual window titles, native independent browser windows using main-owned model/clock. |
| src/chart-host.ts / replay.ts / analytics.mjs / desk.ts | Ordinary chart/timeframes/SMA/drawings/recorded replay/comparisons and baseline approximate analytics/options overlays. Exact unsafe raw values are withheld from floating-point charts. |
| execution-bars.mjs / footprint-math.mjs / footprint-panel.ts | Fixture execution aggregation and exact buy/sell/unknown price bins/totals, correction/availability/reset behavior and visible footprint. |
| book-reducer.mjs / book-panel.ts / book-tiles.mjs / heatmap-panel.ts | Synthetic MBP image/update ladder and exact duration/coverage persistence tiles, gap/reset/stale/unknown/future truth and settings. |
| mbo-reducer.mjs / mbo-panel.ts | Fixture order identity/lifecycle and per-order/per-level totals; sequence blocking/retired streams. Display sort is not exchange queue priority. |
| src/tools.ts / server/catalog.mjs / tools/session-summary | Independently installed trusted same-origin tools consume host state/history contracts; installation requires no static host registry edit or host rebuild. Trusted bundles are not sandboxed; new backend capabilities need deployment. |
| engine/schwab_* / provider_* / adapters.py / prep.py / scripts/local_brief.py | Separately authorized owned Schwab REST/auth/capture, offline injected provider schemas/transports and manual prep/review. Offline startup/export requires none of their provider IO. |

Visible normal workspace: primary/comparison charts (1/5/15-minute controls), watchlist, tool/diagnostics panels, source/instrument/View choices and independent footprint/MBP ladder/persistence heatmap/MBO identities. src/workspace-views.mjs gates those analytical views on manifest executionConventions/bookConventions/heatmapConventions/mboConventions. Current shared Rithmic normalized bars do **not** automatically acquire these synthetic conventions; fresh trades/BBO/history acceptance does not prove live footprint/heatmap/MBO UI delivery or real-depth equivalence. Unsupported source/view shows unavailable instead of inventing data.

Shared history panels use one main-owned availability clock; event/latest state and event/availability/receipt times stay distinct. Play/pause/step/seek, gap/reset/correction/unknown states and exact raw inspection remain. Old saved options/GEX proxy and approximate OHLCV profile are distinct from true fixture footprint/classified options proof. Ordinary chart replay remains dataset-specific; legacy comparisons need not share a complete-session clock.

Workspace controls remain draggable/resizable/tabbed, with multiple native popouts and dynamic instrument/view/panel-ID titles; saved/named layouts preserve independent sources/settings/cutoff/window intents. Secondary controls/details collapse while source/replay/quality stay visible. Explicit Default arrangement uses full-width tab groups in narrow windows, full-height columns in short windows and chart/footprint + wide heatmap + ladder on larger desktop. Restored/manual layouts are not forcibly rearranged. [Responsive evidence](DASHBOARD_RESEARCH.md#responsive-workspace-evidence). Current validated safeguards:1–3 charts, tool+analysis≤12, panels≤17, one watchlist/at most one diagnostics; they are not the future capacity target.

Full [roadmap/checklist/study inventory](#multiasset-plan) remains canonical. Its older “current code” descriptions preserve planning-time state; delivered ledger above supersedes them only for bounded implemented behavior. Execution/removal linkage remains [paused proposal](#mbo-next-proposed-slice); wider DOM/profiles/studies/non-time bars/P03/gamma/backtesting/journaling need new scoped approval.

> Dated supersession, October 10: historical design/proposal/approval sections below remain unchanged. No “not implemented” planning-time statement overrides subsequent shipped evidence; no later shipped fixture claims complete vendor parity or live protocol proof.

<a id="responsive-workspace-design"></a>
## Delivered responsive workspace correction — October 9, 2026

**STATUS: PARTIAL.** The prior compact width-only split below left insufficient ladder/analysis space and failed short-window usability. The existing arrangement function now considers dock width AND height. Spacious>=1480×850 dock: chart/footprint top, heatmap47% height below,420px minimum default side ladder/MBO. Wide but short:55/45 full-height chart/analysis tabs. Narrow but tall:48/52 full-width chart above analysis tabs. Smaller:primary/analysis tabs. Duplicate views and legacy defaults retain their prior semantics. All arrangements remain draggable/resizable/poppable.

These rules run only for new/explicit defaults. Stored trees restore independently; no responsive resize callback or schema change forces their arrangement. Literal old dock shape, active tabs, split proportions and untouched storage-on-load were accepted at the updated UI. User profiles/layouts were not attached or overwritten.

Control overhead reduced through existing native disclosures: Instrument now in View settings; replay fixture header/raw values in pinned evidence; verbose workspace note in diagnostics. Source/View, quality/blocked/errors and shared replay/cutoff remain above analysis. Compact spacing is scoped to panel controls/summary/status, not projection/rendering. Existing heatmap/MBO tooltip reserve remains intact.

Only five existing implementation/test paths changed in this pass: src/workspace.ts, src/workspace-panel.ts, src/workspace.css, src/history-inspector.ts and scripts/browser_history.mjs. Six existing documents receive this current section; their prior bodies are preserved. No new unignored source file, dependency, provider, analytic calculation, rendering engine or ownership/storage architecture.

[Checks/screenshots/limits](DASHBOARD_RESEARCH.md#responsive-workspace-evidence), [operation](../RUNBOOK.md#responsive-workspace-operation), [review stop](../STATUS.md#responsive-workspace-handoff). No providers, credentials, new dependencies, deletions, commits or pushes. Existing calculations/renderers, draggable/resizable panels, independent popouts/dynamic titles and storage/schema contracts are retained. Unrelated uncommitted work is preserved. Stop for review.

<a id="workspace-usability-design"></a>
## Focused workspace usability delivery — October 9, 2026

**STATUS: PARTIAL.** Authorized changes stay inside existing views/contracts. Visible source/instrument/view, replay and quality/blocked/error status accompany a compact workspace toolbar. Native disclosures contain secondary controls and verbose diagnostics; original evidence/raw values remain accessible. Chart/footprint/MBP/heatmap/MBO calculations, renderer engines, model ownership, window lifecycle, schemas/storage keys and safeguards are unchanged.

Desktop explicit Default arrangement: chart/footprint split above a wide heatmap; side ladder about24% dock width; heatmap about46% dock height; MBO tabbed with ladder. Compact dock width below1200px: chart/ladder split (side about35%, minimum300px) above full-width footprint/heatmap tabs. Duplicate views tab with matching views. Watchlist/comparisons remain available; workspaces without analysis retain their original default grouping. Saved docks restore before any default logic; no resize-driven reflow or layout migration. Tables remain exact and scroll at compact widths.

Contextual native titles derive instrument/contract/current view plus panel-ID fragment; dock tabs/iframe accessibility labels/window footer match. Source default resolves to actual applicable views. Titles aggregate panels in a shared window and skip null/closing windows. Updates use existing owner/model/save notifications; no timer or new window architecture.

Nine existing implementation/test paths touched: src/workspace.ts, src/workspace-panel.ts, src/workspace.css, src/history-inspector.ts, src/footprint-panel.ts, src/book-panel.ts, src/heatmap-panel.ts, src/mbo-panel.ts and scripts/browser_history.mjs. Six existing governing/design/research documents updated. No new tracked/unignored source files. Generated evidence and the supplemental compatibility driver remain ignored under runtime/.

175 guarded Node/type/build and50 browser checks passed. Same fixture/cutoff330 before/after screenshots show about171px reclaimed dock height at1680×1100. [Evidence](DASHBOARD_RESEARCH.md#workspace-usability-evidence); [operation](../RUNBOOK.md#workspace-usability-operation); [review stop](../STATUS.md#workspace-usability-handoff).

No providers, credential access, new dependencies, commits or pushes. Rendering engines, calculations, model ownership, movable panels, independent windows, storage keys and v1/v2 saved-layout contracts are retained. Execution/removal linkage remains PAUSED / BACKLOG; live-data readiness/conformance is separate. Physical monitor placement and a full process restart were not independently tested in this run. Earlier S00 preservation and early S01 Chrome egress exceptions remain unresolved, never PASS.

<a id="workspace-integration-design"></a>
## Implemented normal offline workspace integration — October 9, 2026

**STATUS: PARTIAL.** User replaced the follow-up linkage slice with integration of the completed views. [Current review stop](../STATUS.md#workspace-integration-handoff); [evidence](DASHBOARD_RESEARCH.md#workspace-integration-evidence). No analytical algorithm or material architecture replacement. Existing Dockview renderer, main owner, ChartModel, local layout library, chart/footprint/MBP/heatmap/MBO components and history store are reused.

Composition: server/workspace-fixture.mjs validates and combines the unchanged existing history-s01, footprint-p01, book-tiles-p02 and mbo-p02 fixtures. Four current representative instruments keep their generic contract IDs. A new manifest/history ID and dataset IDs prevent conflation with old stored histories;73 receipts sort by availability, source-pack index, original sequence, then get qualified receipt IDs/contiguous global sequence. Local MBO/book sequencing, payloads, exact raw values and event/availability remain unchanged; heatmap coverage-image references get matching qualified receipt IDs. Examples are independent: chart OHLCV and execution bars need not match, MBP and MBO totals need not match. No trade/removal linkage or market/protocol inference.

Workspace-compatible v2 optional additions: analysis panel type with view footprint/ladder/heatmap/mbo, chart view selector, settings.historyReplay{id,cutoff,manifestHash}, settings.heatmapConfigs keyed by manifest hash/instrument ID, windows{id,position{left,top,width,height}}. Strict validation retains previous layouts; current chart≤3 and existing tool+analysis≤12/panel≤17 safeguards stay unchanged. Study-only models skip floating-point candle conversion/chart allocation; raw huge quantities/prices remain usable. Unsupported source shows an explicit message and hides analytic content. Generic Source/Instrument selection remains per panel; all combined-history models share the existing one main-owned availability clock. Chart selection preserves legacy chart behavior/unsafe conversion blocking. Optional replay pins use the existing manifest match/fallback rule; differently pinned stored histories are never silently migrated.

Default arrangement uses existing tabs and a two-column analytical grid; chart area gets a useful initial height, dividers/tabs/split remain adjustable. Popouts are independent native browser windows retaining the main owner's models/clock. Capture accepted child geometry only while tracked/open; save and freeze before Dockview departure teardown, avoiding transient redock overwrites. Named load disables outgoing autosaves after committing the selected snapshot. External panels restore docked; explicit Reopen saved windows recovers stored intents/bounds. Browser/OS clamping and popup restrictions remain visible limits, not complete monitor support acceptance.

Heatmap configuration is persisted only for the new normal-workspace replay source; prior bounded fixture demos retain their reviewed named/reload-default behavior. Completed arithmetic/coverage/correction/color semantics are unchanged. Hidden component mounts preserve their existing lifecycle; this is bounded reuse, not a performance optimization claim.

Normal scripts/start-workspace.mjs builds via installed tsc/Vite then imports the same foreground loopback hub with TRADEDESK_WORKSPACE_OFFLINE=1. In that mode root serves workspace.html; fixture APIs are available and provider state/events/diagnostics are inert, no live polling/start/stop. Direct original hub/default index behavior is retained. Build wrapper disables dotenv/PostCSS-parent discovery, pins project fs allow and emptyOutDir=false; ignored generated configs/bundles are retained. Agent verification redirects the identical launch path to owned assets/history/storage and guards descendants; no current shared runtime/profile launched.

Exact changed-file inventory (20 paths):

New: `server/workspace-fixture.mjs`, `src/workspace-views.mjs`, `scripts/start-workspace.mjs`, `tests/workspace-integration.test.mjs`.

Targeted existing code: `server/hub.mjs`, `src/workspace.ts`, `src/workspace-panel.ts`, `src/workspace-schema.mjs`, `src/workspace-model.ts`, `src/history-clock.ts`, `src/heatmap-panel.ts`, `src/instrument-inspector.ts`, `scripts/browser_history.mjs`.

Existing documents: `PROJECT.md`, `STATUS.md`, `DECISIONS.md`, `RUNBOOK.md`, `README.md`, `docs/DASHBOARD_DESIGN.md`, `docs/DASHBOARD_RESEARCH.md`. Exactly20 changed/new paths; `tests/workspace.test.mjs` was considered but remains byte-identical. Completed calculation/reducer/fixture files were not rebuilt or edited.

Acceptance: I01–I21 cover normal root/first screen/overlay/provider boundary; source labels and chart choice; four analytical panel additions; independent known quantities/future chart withholding; tab/split/grid; two real popouts; gap/recovery/reset; correction329→330; sharedplay/pause/step; save/named settings/cutoff/windows; named restore without autosave overwrite; explicit window reopen; single-window close/reopen; asset/source independence with huge raw quantity; unsupported OHLCV plus legacy chart; switch view/base replay; reload/compact scrolling; legacy route/history retention; actual accepted geometry; complete launcher/hub/Chrome restart with same owned origin/profile and retained history/build marker; zero unexpected app errors/outbound. Existing90 browser and175Node/223Python regressions pass. Independent integration literals at180: first chart close101; first footprint bar quantity5 (2+3); MBP bid2; MBO blocked. At160 MBO bid3.75. All cutoffs0–450 preserve each original example's projections after receipt-marker qualification; unchanged underlying goldens/conservation/checkpoints remain independently tested.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma roadmap remains equities, futures, options and extensions: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 stay partial. Every proprietary study stays in inventory; independently validated equivalents are our implementations, with exact vendor equivalence unresolved and insufficient data/validation blocked. Real protocols/data/rights/licensing/calendars, queue priority/removal causes, broader DOM/profiles/studies, later non-time bars, P03/gamma, backtesting and journaling remain deferred; journaling implementation stays deferred. ES/NQ and fixture assets are examples. 12 instruments/6 charts/3 child windows is a later acceptance workload; the current three-chart safeguard is temporary.

Permanent exceptions, never PASS: original S00 shared-runtime preservation remains unverified (transient shared ownership-lock acquisition was proven); early S01 Chrome bootstrap/background-egress uncertainty remains unresolved. No retrospective investigation or runtime repair. RAPI corrected unredacted SampleOrder logs were user-sent October 8; response pending; 719145 is historical. No restart or conformance approval implied.

Execution/removal-linkage remains **PAUSED / BACKLOG**. Next action is review/physical-monitor desk acceptance, not another analytical slice. No providers/credentials/spending/dependencies/redesign/trading/journaling/capacity/deletion/commits/pushes.


<a id="mbo-shipped-design"></a>
## Implemented bounded synthetic MBO identity/lifecycle — October 9, 2026

**STATUS: PARTIAL.** Explicit implementation approval supersedes the proposal-only gate below, within exactly15 files. [Current handoff](../STATUS.md#mbo-shipped-handoff) owns review stop/results. All conventions are ours, supported by synthetic evidence only; no Rithmic protocol compatibility, exchange queue/arrival, removal-cause or full-market claim.

Identity is the tuple[instrumentId,streamId,orderId]; active maps live in optional history.orderBooks[instrumentId], separate from MBP history.books. The manifest pins strict mboConventions v1; HISTORY_SCHEMA appends synthetic-mbo/1. Old no-MBO manifests remain valid and legacy initial state shape unchanged. Fresh test histories are repinned; no silent migration of old saved histories.

Complete images replace the entire declared synthetic universe for one instrument. Rows require unique valid IDs, explicit bid/ask, raw decimal price strings and strictly positive raw quantity strings; negative/off-grid/unsafe prices remain exact. An accepted image starts a new observed instance marker for each row; marker/receipt order never establishes exchange arrival or priority. Canonically equal numeric prices aggregate exactly while each row retains its original lexical price. Bid levels descend, asks ascend, then ID for deterministic presentation. Level/side quantity sums and active ID counts are separate from MBP totals.

Add requires an absent ID and next contiguous local MBO sequence. Full replacement requires an active ID, preserves its observed-instance marker and may explicitly change price/side/quantity. Remove requires an active ID and ends that active observation, without assigning a cause. A later add with the same tuple gets a new instance receipt. Invalid target/sequence/stream operations apply no partial mutation and block current quantities/counts. Stale orders remain evidence only; UNKNOWN has no current rows/totals, while a valid complete empty image is READY with known zeros.

Global receipt sequences retain original contiguous order, deduplication and conflict semantics. Identical receipt-ID envelopes (except receipt sequence) are ignored; conflicting identity/payload/availability invalidates each affected original/new MBP or MBO map according to its kind. Generic bars/quotes/executions/gaps/resets never become MBO updates. Per instrument, highestObserved[stream] includes rejected/withheld MBO image/mutation sequences, so recovery images must exceed everything already observed for that stream. Updates never heal a blocked state. A new-stream valid image retires the previous stream; explicit reset retires the active stream and requires a valid non-retired complete image. Retired streams cannot reactivate. State serializes high-watermarks/retirement and accepted sequence separately.

Replay admits only availableAt≤cutoff, in receipt sequence; eventTime≤availableAt is separate lineage. The late replacement event125 available160 leaves cutoff159 unchanged; gaps remain unknown until recovery190, never backfilled. All derived order maps are rebuilt through the existing reducer/checkpoints/shared clock. No new store/server/schema/timer or file-deletion policy. Corrupt source stays blocked, damaged derived checkpoints may be bypassed by explicit base replay with original bytes retained.

UI: labelled MBO order/level tables beside existing history controls, exact raw values plus event/available and instance receipt; hover/keyboard details include tuple/latest receipt/unknown claims. Pending/stale/error/source detach clear rows, totals, attributes, tooltips and evidence before accepting another epoch. Existing candles/drawings/legacy replay return on a legacy source. Main/popout share the existing clock; compact views scroll tables, not truncate stored numbers. The legacy watchlist explicitly does not project MBO.

| Exact approved path | Delivered change |
|---|---|
| NEW src/mbo-reducer.mjs | Atomic lifecycle, high-watermarks/retirement, exact identity/quantity view. |
| NEW src/mbo-panel.ts | Read-only fixture order/level tables and unknown/error presentation. |
| NEW tests/mbo-reducer.test.mjs | Independent states/conservation, all-cutoff replay, store/restart/crash/corruption. |
| NEW tests/fixtures/mbo-p02.json | 15 envelopes,17 independent goldens, four generic assets. |
| src/history-contracts.mjs | Strict optional MBO conventions and six event kinds; schema pin. |
| src/history-reducer.mjs | Separate lazy MBO maps; affected-map receipt conflict handling. |
| tests/history-contracts.test.mjs | Strict MBO validation and old manifest/event compatibility. |
| tests/history-reducer.test.mjs | MBP/MBO coexistence, qualified IDs and cross-protocol conflicts. |
| src/workspace-panel.ts | Mount MBO, fixture context, suppress unsupported placeholder candles. |
| scripts/browser_history.mjs | Exclusive --mbo owned fixture/demo/browser mode; old guards/modes retained. |
| PROJECT.md | Current delivered scope/full roadmap. |
| STATUS.md | Concise handoff, acceptance, exact demo, stop point. |
| DECISIONS.md | Approval/conventions/exceptions/next approval boundary. |
| docs/DASHBOARD_RESEARCH.md | Independent evidence, final suites and limits. |
| docs/DASHBOARD_DESIGN.md | Implemented contract and next proposal. |

M01–M10 passed for this bounded contract on final source; [independent/browser evidence](DASHBOARD_RESEARCH.md#mbo-evidence). Tests include unequal identity scopes, side-changing replacement, image omissions/empty maps, same-instant receipts, invalid targets, skipped/repeated/wrong streams, observed watermark recovery, stream retirement, original/new cross-protocol conflicts, corruption and guarded child exits. No claims beyond fixture conventions.

<a id="mbo-next-proposed-slice"></a>
Next proposed slice, NOT approved: explicit fixture-authored execution/removal linkage proof. Specify separately qualified references and availability/revision rules; show linked, partial, contradictory and unknown/unlinked outcomes. Independently reconcile exact linked quantities without converting ordinary disappearance into a fill/cancel or guessing cause from matching prices/volumes. Require base/checkpoint/no-lookahead/restart and synchronized browser goldens, then review its exact allowlist before implementation. No live adapter, queue model or proprietary formula proposed in that bounded slice.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma scope remains equities, futures, options and extensions: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 remain partial. Real MBO/protocols/queue priority, supported execution/removal attribution, pull-stack/book-speed, wider DOM/profiles/studies, later non-time bars, P03 options/gamma, backtesting and journaling remain on the roadmap; journaling implementation is deferred. Independently validated equivalents are our implementations with purpose/inputs/calculation/validation/differences; exact vendor equivalence stays unresolved and insufficient data/validation stays blocked. Fixture classes and ES/NQ are examples, not scope limits. 12 instruments/6 charts/3 child windows is a later acceptance workload; the current three-chart safeguard is temporary.

Permanent exceptions, never PASS: the original S00 run's shared-runtime preservation remains unverified (transient shared ownership-lock acquisition was proven); early S01 Chrome bootstrap/background-egress uncertainty remains unresolved. Later guarded runs do not resolve either. No retrospective investigation or runtime repair. RAPI corrected unredacted SampleOrder logs were user-sent October 8; response pending; 719145 historical. No provider restart or conformance approval implied. Performance, real depth/rights/licensing/calendar/session, power-loss/multiwriter/full accessibility/physical-monitor acceptance remain OPEN. Existing finite validation/work safeguards are not product limits. No providers, credentials, spending, new dependencies, server/workspace-schema changes, trading, journaling implementation, capacity expansion, deletion, commits or pushes. Stop for review.


<a id="mbo-final-proposal"></a>
## Final bounded synthetic MBO identity/lifecycle proposal — October 9, 2026

**STATUS: PARTIAL. Proposal only; implementation approval pending.** Kevin accepted the bounded heatmap on recorded H01–H12 evidence, without resolving historical exceptions or wider gates. Recommend one fixture-only MBO slice: exact observed order identities and side/price totals in main/popout panels on the existing shared clock. Our implementation, not vendor/exchange equivalence, trading or a verified queue.

### Contract and transitions

Keep MBO in optional history.orderBooks[instrumentId], separate from MBP history.books. Add optional strict mboConventions v1 to the manifest and append synthetic-mbo/1 to the pinned HISTORY_SCHEMA descriptor. Declare identity='instrument-stream-order', image='complete-replacement', update='explicit-add-full-replace-remove', sequence='instrument-stream-contiguous', recovery='higher-image-or-new-stream', reset='retire-stream-image-required', time='available-at', coverage='declared-synthetic-universe-only', priority='unknown', removalCause='unknown', quantityUnit='fixture-quantity', evidence='synthetic-fixture'. Existing manifest/reducer versions remain 1; old manifests without MBO stay valid, initial/legacy state shape unchanged. Fresh owned fixture histories are repinned; differently pinned saved histories are preserved, never migrated silently.

The envelope stays {sequence,id,instrumentId,kind,eventTime,availableAt,data}: contiguous global receipt sequence, valid existing IDs, nonnegative safe integer UTC seconds, monotonic availableAt>=eventTime. Instrument/order/stream IDs use the existing validId contract. Identity is a tuple (instrumentId,streamId,orderId), represented by nested maps or canonical tuple encoding, never ambiguous colon concatenation. A row is {orderId,side,price,quantity}: explicit bid/ask, raw decimal strings, quantity>0; negative/off-grid/unsafe price magnitudes remain exact. No tick/market validity invented. Same-price distinct IDs are valid; image duplicate IDs are rejected.

| Kind / strict data | Atomic behaviour |
|---|---|
| mbo-image {streamId,mboSequence,complete:true,orders:[rows]} | Full replacement of the declared synthetic instrument/stream order universe, not a delta or top-N snapshot. Rows omitted from a valid image cease to be observed active orders, with cause unknown. Empty complete image is READY, totals 0. Missing/false complete or malformed rows reject admission; history retained. Image array order conveys no priority. |
| mbo-add {streamId,mboSequence,order:row} | READY/current stream/next sequence only; orderId must be absent. Add exact quantity. A removed ID may be added again as a new observed instance, not continuation of its earlier instance. |
| mbo-replace {streamId,mboSequence,order:row} | Target must exist. Replace its entire side/price/quantity atomically, retaining orderId. Price/side changes allowed by this synthetic convention; positive absolute quantity, never increment or partial patch. Zero requires explicit remove. No priority-retention claim. |
| mbo-remove {streamId,mboSequence,orderId} | Existing target only; subtract its current exact quantity and cease showing it active. No execution/cancel reason inferred. Distinct repeated remove is an invalid transition; an identical duplicate envelope is ignored. |
| mbo-gap {reason} | Withhold current rows/counts/level totals from this availability instant; retained map is stale evidence only. No inferred earlier gap start. Updates cannot recover it. |
| mbo-reset {reason} | Same withholding, plus retire the current stream; require an authoritative image of a new, never-retired stream. No source/history deletion. |

Per instrument retain current stream, last accepted MBO sequence, highest observed sequence by stream, retired streams, status/reason and stale order evidence. Any admitted image/add/replace/remove updates its observed high-watermark even if it cannot be applied. First/new-stream image may start at any positive sequence; same-stream recovery image must exceed its prior highest observed sequence, not merely last accepted sequence. New-stream image retires the old stream; retired streams cannot reactivate. A sequence jump/repeat, wrong stream, stale image, duplicate active add or unknown replace/remove blocks that instrument's MBO only, retaining prior evidence; subsequent mutations stay withheld until an eligible image. Never apply a partial transition before blocking.

Global receipt-ID deduplication remains unchanged: identical canonical envelope except receipt sequence is ignored; changed payload/availability/identity under the same envelope ID records a conflict and invalidates each affected original/new MBP or MBO projection according to its own kind. No protocol cross-conversion or double counting. MBP/MBO streams can legitimately disagree in a test; show independently labelled totals, no inferred reconciliation. Generic quote/bar/execution/gap/reset events do not become MBO operations.

Every image/add creates an observed-instance receipt marker; replace preserves it, remove ends it, and a new image re-establishes observations without claiming continuity through a gap. EventTime/availableAt/sourceSequence remain lineage, not queue rank or exchange arrival. Replay admits only availableAt<=cutoff, in global sequence; equal-time receipts reduce in that sequence and the displayed accepted state includes all of them. Late replace/image changes the observation at its later availability only, never an earlier state or missing interval. No retrospective revision/cancel protocol.

Exact side/price level totals sum active quantities using existing rational arithmetic and canonical numeric price keys, preserving raw rows. Order counts are observed fixture records, not full exchange counts. Display side, price, ID, exact quantity and receipt lineage; levels best price first, equal-price IDs sorted by code-point for stable presentation, explicitly labelled display order—not queue priority. READY empty versus BLOCKED unknown distinguished: blocked totals null and active table empty. Clear all rows/totals/tooltips/evidence/attrs during pending/stale/error/source detach. No timers, preferences, workspace-schema changes or MBP-to-heatmap wiring.

### Worked independent golden example — invented equity values

Local MBO sequence below is distinct from global receipt sequence. Stream A; c denotes an explicit ask, others bids.

| Available | Receipt | Expected exact bid / ask totals |
|---|---|---|
| 120 | Complete image A/1: a bid100×2, b bid100×3, c ask101×4 | 5 / 4; bid100=5, 2 bid IDs |
| 130 | Add A/2: d bid100.5×1.25 | 6.25 / 4 |
| 140 | Replace A/3: b bid100.5×1.5 | 4.75 / 4; bid100=2, bid100.5=2.75 |
| 150 | Remove A/4: c | 4.75 / 0; disappearance cause unknown |
| 160 | Late replace A/5: a bid100×1, eventTime125 | 3.75 / 0; cutoff159 still 4.75 / 0 |
| 170 / 180 | Mutation A/7 skips6; then A/8 | BLOCKED, totals unknown; neither applies |
| 190 | Complete recovery image A/9: a bid100×2, c ask101×0.5 | 2 / 0.5; no fill of [170,190) |
| 200 / 210 | Reset; then retired-A image A/10 | BLOCKED, totals unknown |
| 220 | Complete new-stream B/1 empty image | READY 0 / 0 |
| 230 | Add B/2: a bid99.75×0.00005 | 0.00005 / 0; new observed instance |

Conservation: add delta +1.25; replace b removes3 then adds1.5, net−1.5; remove c subtracts4 from asks; late replace a subtracts2/adds1, net−1. Images independently reset totals to the exact sum of their rows. A second instrument can concurrently use ID a (e.g. future price−0.10/quantity0.25) without collision; an extension fixture retains price/quantity9007199254740993 exactly. Options/extensions remain generic bindings, not scope ceilings.

### Exact future implementation allowlist — 15 files, no optional paths

| File | Bounded responsibility |
|---|---|
| NEW src/mbo-reducer.mjs | Exact transitions/high-watermarks/retired streams, tuple identity, read-only order/level view. |
| NEW src/mbo-panel.ts | Scoped fixture order/level tables, unknown/lineage labels, pending/error/lifecycle clearing. |
| NEW tests/mbo-reducer.test.mjs | Independently authored transition/conservation/replay/checkpoint/restart/descendant-crash/corruption cases using existing HistoryStore. |
| NEW tests/fixtures/mbo-p02.json | Compatible generic four-asset bindings, invented receipts and literal golden maps/totals/counts. |
| src/history-contracts.mjs | Strict optional MBO manifest/six event kinds and descriptor pin; preserve existing kinds. |
| src/history-reducer.mjs | Lazy separate orderBooks dispatch and original/new protocol-aware conflict invalidation. |
| tests/history-contracts.test.mjs | Raw-value/identity/image/sequence validation; absent conventions/old fixture compatibility. |
| tests/history-reducer.test.mjs | Independent MBP/MBO namespace/coexistence/collision/availability expectations. |
| src/workspace-panel.ts | Mount MBO, identify MBO-only fixture as derived (hide candle controls/placeholders), truthful watchlist/context; preserve existing panels. |
| scripts/browser_history.mjs | Exclusive --mbo owned materialization, literal-golden browser suite/demo; keep all guards/startup restrictions/old modes. |
| PROJECT.md | Scope/delivery/retained roadmap. |
| STATUS.md | Concise actual evidence/demo/limits/review stop. |
| DECISIONS.md | Chosen synthetic semantics and exceptions. |
| docs/DASHBOARD_RESEARCH.md | Actual independent/runtime/browser evidence and unknowns. |
| docs/DASHBOARD_DESIGN.md | Final implemented contract and next proposed action. |

No changes to MBP reducer/panel/tiles/heatmap, clock/model/contracts.ts/workspace schema/global CSS/store/server/hub/engine/provider/package/lockfiles/instructions, or existing fixture JSON. Current history state is dynamically carried through the unchanged store/clock; MBO-only bars are already empty, requiring only the allowed workspace derived-state branch. Tests extend the new MBO test file for store/crash coverage, not the store itself. If any excluded path becomes necessary, stop and raise that concrete conflict.

### Mandatory acceptance — proposed M01–M10, NONE run yet

| Gate | Independent case / acceptance |
|---|---|
| M01 identity/exactness | Literal maps for four generic assets, repeated IDs across instruments/streams, same-price orders/lexical price aliases, negative/tiny/unsafe strings; raw fixture unchanged. |
| M02 quantity conservation | Independent fixed-scale BigInt oracle, not production arithmetic/reducer; after every valid receipt, per-side/level sum equals active-row sum and expected add/replace/remove delta. Side-changing replacement conserves total except explicit quantity delta; same-side counts/levels correct, image omissions and empty image independently expected. |
| M03 complete-image/lifecycle | Reject malformed/incomplete image, duplicate image ID, zero/negative/numeric quantity; atomic duplicate add/missing replace/remove blocking; full replace/move/side change, remove/re-add new instance, valid empty vs unknown; identical envelope idempotent. |
| M04 sequencing/quality | Before-image update, skipped/repeated/wrong stream, explicit gap/reset/stale/retired image and conflicts; serialized observed watermark prevents image below observed gap seq; same-stream higher/new-stream recovery; no partial apply or stale current totals. |
| M05 availability | All integer cutoffs0–230 plus before/at each receipt, equal-time receipt order; late160 not visible159 and no gap backfill. Literal expected active maps at transitions and interval states, including instance/lineage markers. |
| M06 replay/checkpoint | Incremental replay, full base replay and real HistoryStore checkpoint seek agree at every cutoff/every eligible prefix checkpoint, including ties, blocked state, watermarks/retired streams and global seen/conflict state. MBP/MBO coexistence and original/new cross-protocol collision fixtures independently asserted; no conversion. |
| M07 restart/crash/corruption | Fresh test-owned store reopened normally; guarded child exits before/after commit and before checkpoint publication; committed state recovers, uncommitted/pending/unknown artifacts retained and withheld with explicit disposition required. Malformed/checksum-bad journal, damaged checkpoint and mismatched manifest block visibly; explicit base bypasses only derived checkpoint and retains bytes. No power-loss guarantee. |
| M08 main/popout | Fresh startup-restricted browser: same instrument in both windows; seek140/159/160/170/190/200/220/230 matches literal order/level/count goldens; shared pause/step/play; same-ID other assets isolated; no queue/removal-cause labels or fabricated candles. |
| M09 lifecycle/visual | Pending/stale/error clearing incl attrs/tooltips; close/redock/reopen, named/reload, source switch and clock/subscriber cleanup; legacy restored. Before/after/gap/recovery/empty screenshots and keyboard/hover evidence at1680×1100 and1024×1000 with scrolling. Physical-monitor/full-accessibility acceptance remains open. |
| M10 regression/preservation/demo | Guarded full Node/Python/type/build plus fresh existing heatmap/MBP/P01/S01 browsers. Parent/child/grandchild guards, fresh owned profiles/storage/temp, proxy/DNS before Chrome, zero application outbound/unexpected errors, denied background attempts recorded. Byte-baseline exact allowlist/old document suffixes, HEAD/index and own sentinels unchanged. Test exact demo startup/shutdown and known recorded PID absence, never raw test:phase4 or shared runtime. |

After implementation approval, planned installed-Node runner suffixes: scripts/browser_history.mjs --verify --headed --mbo and --demo --mbo. They do not exist yet and were not run. Demo will set main/comparison to fixture equity, pop comparison out, seek the worked transitions, pause from the other window and show IDs plus exact totals; Ctrl+C ends only owned processes. No new dependencies required.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma equities/futures/options/extensions roadmap remains intact: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 stay partial. Queue priority, trade linkage/removal causes, pull-stack/book-speed, broader DOM/profiles/proprietary studies, later non-time bars, P03 options/gamma, production data/rights/licensing/calendar/session and performance/power-loss/physical-monitor acceptance remain deferred. Journaling remains in scope with implementation deferred. Independently validated equivalents remain our implementations with purpose/inputs/calculation/validation/differences; insufficient evidence stays blocked. ES/NQ/fixture classes and the 12 instruments/6 charts/3 windows workload are not product limits; current three-chart safeguard is temporary.

Proposal only: no implementation or test/browser/provider launch, credentials/shared runtime/lock access, new dependencies, spending, feed/session changes, trading, journal implementation, capacity expansion, automatic deletion or other cleanup, commits or pushes. S00 historical shared-runtime preservation exception and early S01 Chrome egress uncertainty remain unresolved, never passed; no investigation/repair. RAPI corrected unredacted SampleOrder logs user-sent October 8; response pending; 719145 historical. Stop for review.


<a id="p02-heatmap-shipped-design"></a>
## Implemented bounded P02 persistence-heatmap contract — October 9, 2026

**STATUS: PARTIAL.** The finalized proposal below is implemented only within its exact 13-file allowlist. Kevin's implementation approval adds editable bucket widths/caps and mandatory unequal spatial coverage cases; those supersede the earlier manifest-only UI recommendation. This is our fixture MBP observation-persistence implementation, not proprietary Deepcharts equivalence or completed P02/F11/F12 coverage. [Current handoff](../STATUS.md#p02-heatmap-shipped-handoff) owns acceptance and review stop.

### Exact arithmetic, intervals and coverage

Raw decimal price/quantity/configuration strings are retained. Exact rational BigInt arithmetic calculates bins, quantity-duration, means, coverage fractions and intensity thresholds; nonterminating means display as reduced fractions. Only bounded time controls/relative pixel proportions and 0–16 palette bands are converted to display numbers. Unsafe time boundaries or excessive fixture projection fail visibly without rounding or truncating stored prices/history.

Time buckets are [origin+n×seconds, origin+(n+1)×seconds), UTC availability time; default origin 0/seconds 20. Quantities are piecewise constant after receipt, clipped to declared capture [120,240) and current cutoff. Pre-window prefix seeds initial state; simultaneous receipts reduce in ordered global sequence before any positive duration. Price bins use exact floor((price-priceOrigin)/width), half-open; default widths are per generic fixture instrument, adjustable positive decimal strings. Neither is a verified exchange tick/session convention.

Strict optional heatmapConventions v1 pins the proposed fields, including each instrument's fixture quantity unit/origin/base width/lower/upper/cap and **coverageByImage** declarations {imageId,lower,upper}. An accepted authoritative image starts that explicitly declared range; other images use the explicitly declared instrument default range. Empty range means no spatial coverage. This metadata is invented fixture evidence, not a new book event protocol. Base declaration/override bounds must be base-grid aligned and contained; arbitrary display widths are rebuilt from segments, leaving any partially covered edge unknown. Absent conventions preserve the old ladder/footprint/legacy flow and withhold this opted-in projection.

For side/price bin/time cell, let Qobs(t) be the sum of observed levels inside both the target bin and the declared ready image range. Let full(t) mean the entire target bin is covered at that instant. Over elapsed eligible time:

- Observed subtotal Dobs = integral Qobs(t)dt, exact fixture-quantity·seconds. It can include partially covered spatial intervals and must not be called a full unknown integral.
- Complete-bin subtotal Dfull = integral over full(t) only. Fully covered seconds K are that same set's duration; missing seconds M=elapsed−K; partialPriceSeconds counts ready overlap that does not cover the whole bin. Future time is tracked separately.
- MeanKnown=Dfull/K, exact rational when K>0; null otherwise. Coverage fraction K/elapsed is null before elapsed time. Do not divide Dobs by K when spatial coverage changes.
- Time/price aggregation rebuilds from the ordered segments. Across price bins, coverage is the time intersection when the entire resulting bin is known, never the sum/union of their individually covered seconds. Observed subtotals are conserved over declared range; unrelated instruments/units/sides stay separate.

| Unequal price-coverage example, bid | Fine A=[100,100.5) | Fine B=[100.5,101) | Aggregated [100,101) |
|---|---|---|---|
| [180,200): A known throughout, B only last 10 s | Dobs=40; K=20 | Dobs=30; K=10 | Dobs=70; Dfull=50; K=10/M=10; MeanKnown=5, hatched |
| [200,220): A first 10 s, B last 10 s | Dobs=20; K=10 | Dobs=30; K=10 | Dobs=50; Dfull=0; K=0/M=20; mean unknown, hatched |

The earlier proposal's D/K expression is valid where D includes only whole-bin-covered observations. The distinct Dobs/Dfull fields now make unequal coverage explicit. A positive partial subtotal with no common covered instant never becomes a mean, zero or complete coverage.

Inside declared full coverage, an omitted/deleted level means known zero fixture quantity; outside coverage or before an image/gap/reset/discontinuity/stale/conflict it is unknown. Recovery only establishes forward coverage. No inferred silence/heartbeat, stale carry, zero fill, fill of previous gaps, complete exchange coverage or removal cause.

### Availability, durability and visible behaviour

Reuse unchanged reduceHistory/book reducer. Existing absolute updates/higher/new-stream images affect held depth at availableAt only. The late fixture image eventTime 135/availableAt 170 changes [170,180), leaving earlier history and the gap intact; retrospective revisions of prior receipts remain unsupported. Every accepted epoch/configuration/source/cutoff rebuilds from the full admitted ordered prefix. A latest checkpoint state alone cannot reconstruct earlier duration; checkpoint-backed API includes the prefix, verified equal to explicit base replay at every integer cutoff 0–240. No new tile store, incremental cache or checkpoint writer.

Pending/stale/error/corrupt/source-detached states clear tiles, tooltips, exact evidence and numeric attributes. Invalid configuration fails visibly and Restore defaults recovers without source changes. Existing immutable history store remains unchanged; restart and guarded before/after-commit child crashes retain journal/orphan evidence. Corruption blocks; explicit base bypasses a derived checkpoint while retaining damaged bytes. No migration, repair or deletion policy.

Quantity colour is fixed MeanKnown/cap, not integrated duration. Band 0 for zero, otherwise min(16,ceil(16×MeanKnown/cap)) calculated exactly; cap default 10, positive raw decimal editable per panel/instrument and common to Bid/Ask. Tiny positive is band 1, huge quantity clips at 16 with exact value/clipped label. No viewport/seek autoscale. Base #14212c; Bid #55b8ff/Ask #ffb35c endpoints; channel=base+floor((endpoint−base)×band/16). Only complete elapsed coverage receives a quantity band. Partial elapsed area is neutral hatch, future area a distinct pattern/text; both forming complete and forming partial cells separate future proportions. White-on-dark quantity/side labels and keyboard focus/evidence avoid hue-only meaning; full accessibility certification remains open.

Per-panel/instrument settings live in a private symbol Map on the existing main-owned model, follow redock/reopen of that panel, and reset to manifest defaults on named/reloaded models. They do not touch saved-layout schema/storage. Identical panel configurations yield identical cells; independent panels may intentionally use different configurations. The 4096-side-cell fixture work guard and scrollable prototype rectangle are temporary bounded-work protections, not market/product capacity promises. Compact panes require horizontal/vertical scrolling; no responsive redesign or performance claim.

### Final 13-file delivery

NEW: src/book-tiles.mjs, src/heatmap-panel.ts, tests/book-tiles.test.mjs, tests/fixtures/book-tiles-p02.json. Targeted existing: src/history-contracts.mjs, tests/history-contracts.test.mjs, src/workspace-panel.ts (import/mount only relative to this turn's baseline), scripts/browser_history.mjs (exclusive --p02-tiles mode, golden browser checks/demo). Existing documents: PROJECT.md, STATUS.md, DECISIONS.md, docs/DASHBOARD_RESEARCH.md, docs/DASHBOARD_DESIGN.md. No optional extra source paths or reducer/clock/model/store/server/package/schema/provider changes. All earlier uncommitted work retained. [H01–H12 evidence](DASHBOARD_RESEARCH.md#p02-heatmap-evidence).

<a id="p02-next-proposed-slice"></a>
### Next proposed slice — synthetic MBO identity/lifecycle; NOT approved

Recommend a bounded fixture MBO first slice: instrument-qualified order IDs, authoritative image and explicit add/replace/remove receipts, sequence/gap/reset invalidation, exact order/level totals and a visible read-only identity projection sharing the existing clock. Separate MBP and MBO semantics; removal does not establish execution/cancellation cause or real exchange queue priority. Independent lifecycle/conservation/no-lookahead/checkpoint/restart/browser goldens required. It needs a separately reviewed exact allowlist/contract proposal before any edits; none started here.

Preserve full 95-check/39-study/P01–P03 non-trading Deepcharts Pro + DeepDOM + DeepGamma roadmap across equities/futures/options/extensions. Later queue/trade linkage/removal cause, pull-stack/book-speed, DOM filters/profiles/proprietary studies, non-time bars, P03 options/gamma, journaling implementation, data/rights/licensing and performance/capacity acceptance remain deferred, not dropped or completed. Independent equivalents require purpose/inputs/calculation/validation/differences; insufficient data or validation stays blocked. Provider approval and the RAPI pending response remain separate.


<a id="p02-heatmap-final-proposal"></a>
## Final proposed P02 persistence heatmap — fixture-only S03 follow-up — October 9

**STATUS: PARTIAL. Proposal only; implementation approval pending.** This section finalizes the previously tentative P02 tile proposal. The existing S03 MBP ladder remains shipped and awaiting review; this request does not accept S03 or authorize implementation. Our heatmap will measure the persistence of observed fixture depth, not executions, orders, dealer positioning or exact Deepcharts behavior. No new data/provider/dependency is required. Existing mathematical/history contracts were inspected directly; every convention below is a recommended choice, not a verified exchange rule.

### Visible outcome and bounded configuration

A read-only heatmap next to the existing fixture ladder, time increasing left-to-right, higher exact price bins above lower ones. Each time/price cell contains separate labelled Bid and Ask halves; quantities are never blended or netted. Solid brightness means mean observed resting quantity over fully reconstructable elapsed time. Missing elapsed coverage is neutral hatched; future time has a distinct diagonal pattern and label. Hover or keyboard focus reveals exact quantity-duration, known-time mean, covered/missing/future seconds, price/time boundaries and source/gap lineage. Cell selection is local and ephemeral; pause/seek/source/cutoff come from the existing shared clock. No new timer or user-layout migration.

Defaults: 20-second UTC availability buckets, time origin 0, exact analytical price bins (fixture equity 0.5/future 0.25/option 0.05/extension 1, origin 0), and fixed intensity cap 10 fixture quantity units for both sides of each instrument. Fixture instrument definitions carry their own unit labels, bounded price range and scale; there is no asset-class/symbol whitelist. These defaults are demonstrator choices, not exchange tick sizes, product limits or production thresholds. For the worked equity fixture: capture [120,180), price coverage [99,104), width 0.5. Huge extension prices use a narrow explicitly declared range around those exact prices, never an enormous dense grid.

All calculation/display configuration is versioned and pinned in the fixture manifest, not inferred from current candles. This first slice has no new editable/persisted user preferences: comparison configurations are supplied as independently tested fixture parameter cases. Saved/named layouts retain their current contracts and restore the same manifest defaults. GPU/adaptive tiling, interactive filtering/scale presets and broader settings persistence remain later work.

### Exact conventions and calculations

| Topic | Final recommendation | Boundaries and differences |
|---|---|---|
| Time basis | Integrate on availableAt, applying envelopes in receipt sequence. Event time remains tooltip lineage. At equal availability, apply every envelope in sequence; only the final accepted state has positive duration after that instant. | Current contract is whole UTC integer seconds with monotonic availability. No subsecond/exchange ordering claim. Sequence gaps become blocked at their observed availability, not an invented earlier loss time. Previous held intervals describe the fixture observation convention, not proof that no market event was missed. |
| Time cells | T=origin+floor((t-origin)/bucketSeconds)×bucketSeconds; membership [T,T+bucketSeconds). For cutoff C, integrate only the intersection with [captureStart,min(C,captureEnd)). An event exactly at the end belongs to the following interval and contributes zero duration to the prior one. | Calculate boundaries/durations with safe integer checks/BigInt. Cells extending past C distinguish future/unelapsed time from missing elapsed data. No persistence painted after cutoff/capture end or before an image. Capture bounds are fixture metadata, not an exchange session/calendar. |
| Price cells | k=floor((rawPrice-priceOrigin)/width); bin [priceOrigin+k×width,priceOrigin+(k+1)×width). Width is a positive decimal string. Sum levels of the same side in the bin at each instant; then integrate. | Exact rational floor, including negatives and unsafe integers; no source-price snapping. Bid and ask coexist as separate halves even in the same bin/locked/crossed fixture. Price coverage bounds align to bin boundaries. Outside-range levels stay in raw history but are outside the displayed integral and totals. |
| Quantity-duration | D(side,bin,cell)=sum over reconstructable segments of Q(side,bin)×elapsedSeconds. Units are that instrument's declared quantity-unit·seconds. | Fixture labels remain synthetic. Shares·s or contracts·s become valid only after verifying actual quantity-unit inputs. No price multiplier, notional, orders count, executed volume, trade aggressor or cross-instrument pooling. D is an observed subtotal when coverage is partial; do not label it the full unknown integral. |
| Mean and coverage | K=sum reconstructable elapsed seconds; M=sum missing elapsed seconds; E=K+M. MeanKnown=D/K if K>0; otherwise null. Covered fraction=K/E if E>0; otherwise null. Track future/unelapsed duration separately. | Never substitute zero for M or divide by full bucket duration to dilute missing data. Fully covered empty fixture image gives known zero; before-image/gap/reset/discontinuity/conflict gives unknown. Fractional means/coverage serialize as exact reduced numerator/denominator strings, with a fraction display when decimals do not terminate. Raw values and exact D remain unrounded. |
| Aggregation | Time coarsening adds D and K/M durations over disjoint time pieces, then recomputes MeanKnown. Price coarsening adds same-side D/instantaneous quantities, while coverage duration is shared, not added once per level/bin. | Recompute from segments for arbitrary incompatible grids; do not average cell means, average colours or double-count covered seconds. Each instrument/side stays independent. Conserved total is the within-declared-range observed quantity-duration, not all exchange liquidity. |
| Sparse absence/coverage | A new explicit synthetic manifest declaration says images/contiguous updates enumerate the fixture's observed levels within the declared fixed price range throughout the bounded capture. Omitted/deleted levels inside it mean zero observed fixture quantity while ready. All outside-range coverage stays unknown. | This stronger zero convention is permitted only by explicit fixture evidence. Current bookConventions alone does not establish it; absent heatmap coverage metadata blocks the heatmap while preserving the ladder. Do not apply this rule to limited/top-N real MBP or infer coverage/heartbeat from silence. |
| Missing interval | Missing sequence, book gap/reset, stream mismatch, stale image or book-related conflicting identity makes the instrument's declared range unknown from that envelope's availableAt until valid image recovery. Updates cannot heal it. Keep the reason and retained stale evidence. | No stale-depth carry into blocked intervals, inferred loss duration, session fill, automatic timeout, deletion or repair. Recovery creates forward coverage only; it does not fill the earlier gap. Generic latest snapshots do not establish book coverage. |

For a partially covered elapsed cell, expose D/MeanKnown/K/M but use neutral hatching for its elapsed area, not a full quantity colour. Fully covered elapsed cells receive quantity colour; genuinely zero cells use the dark base with an explicit known-zero tooltip. Future area remains distinct and unpainted. A forming cell's coloured elapsed portion is labelled forming and is not extrapolated across the rest of the bucket. Therefore a bright short observation cannot visually masquerade as a fully covered bucket.

### Corrections, rebuild and durability

Reuse the approved S03 book reducer through reduceHistory, including duplicate/conflict handling. This slice adds no book-correction/cancel protocol. A late corrected value represented by an already-supported contiguous absolute update or higher/new-stream authoritative image changes Q only at its availableAt. It cannot revise earlier heatmap intervals using its old eventTime. A purported retrospective revision of a prior receipt is unsupported/blocked, not silently applied. Full original envelopes remain immutable; a recovery image does not repair a historical gap.

The verified hub returns the full ordered prefix filtered through cutoff; HistoryClock publishes that prefix alongside accepted checkpoint state. Rebuild tiles from this entire prefix and pre-window state on every accepted seek, cutoff/source/configuration change and epoch. A current book checkpoint alone cannot reconstruct pre-checkpoint durations: do not claim otherwise. The bounded first slice has no tile checkpoint/cache store or incremental performance optimization. Mandatory equality is full-prefix tiles from checkpoint-backed API versus explicit base API, at every fixture cutoff. Tile data are deterministic derived projections, not mutable source history.

During pending/error/stale requests, source detachment and corruption, clear all heatmap cells, tooltips/evidence and numeric attributes before accepting the next epoch; no future or old tile survives. Installed immutable store/commit/restart mechanisms remain unchanged. Corrupt source/checkpoint blocks; explicit base replay bypasses a damaged derived checkpoint while retaining it. Existing guarded descendant crash tests are extended in the new tile test file to verify the same source survives a before/after-commit crash and rebuilds the correct tiles. No new disk tile writer, power-loss guarantee, silent migration or automatic deletion.

### Colour and intensity, fully specified

Use fixed linear mean quantity, not integrated D, for brightness so a longer time bucket holding the same quantity does not become brighter merely because it is wider. Let S be the manifest's positive exact per-instrument cap (default 10 synthetic units, common to bid/ask). For a fully covered elapsed cell: I=min(MeanKnown/S,1); band=0 when MeanKnown=0, otherwise min(16,ceil(16×MeanKnown/S)). Compute this ratio/comparison/ceiling exactly before any display conversion; tiny positive quantity remains band 1, huge quantity safely clips to band 16. Mark MeanKnown>S as clipped in the tooltip; the exact value remains visible. Missing/future cells have no intensity band. Partial known means remain inspectable without normal quantity colour.

Palette: band 0 base RGB(20,33,44) #14212C. Bid endpoint RGB(85,184,255) #55B8FF; Ask endpoint RGB(255,179,92) #FFB35C. For band b in 0..16, each channel=base+floor((endpoint-base)×b/16). Dark-to-bright blue bid and amber ask, with side text/legends/focus values; colour alone never conveys side or missingness. Unknown is neutral grey hatching (#59616A lines on the base), future uses a separate labelled pattern. Exact hue/contrast/keyboard readability must pass browser review before acceptance; this is not an accessibility certification.

No viewport maximum, percentile/log autoscale, shared scale across unrelated units or automatic rescaling during seek. A cell with identical quantity/configuration has identical colour in both windows and at different cutoffs. Wider price bins can contain more quantity and legitimately brighten: show the exact bin width/cap/unit in the legend. Bid/ask use the same cap within an instrument; different instruments retain independent unit/scale labels.

### Worked trader example — invented values

For bid price 100 inside [100,100.5), capture [120,180), 20-second buckets, S=10 fixture units:

| Available instant | Declared fixture observation | Held interval |
|---|---|---|
| 120 | Authoritative image: bid quantity 2 | [120,140) quantity 2 |
| 140 | Contiguous absolute update: quantity 4 | [140,150) quantity 4 |
| 150 | Gap detected | [150,160) unknown |
| 160 | New authoritative image: quantity 6 | [160,180) quantity 6 |

At cutoff 180 the trader sees:

| Time cell | Exact observed D | Coverage | Mean known / appearance |
|---|---|---|---|
| [120,140) | 2×20=40 fixture-unit·s | 20/20 s | 2; bid band 4, blue #244660 |
| [140,160) | 4×10=40 fixture-unit·s | 10/20 s | Observed mean 4, full mean unknown; neutral hatch with 10 s missing |
| [160,180) | 6×20=120 fixture-unit·s | 20/20 s | 6; bid band 10, brighter blue #3C7FAF |

Coarsening to [120,180): observed D=200 fixture-unit·s, K=50 s, M=10 s, coverage 5/6, MeanKnown=4. The cell remains hatched; 200/60=10/3 is **not** a valid full mean because missing depth is unknown. Same-side price grouping adds quantities but does not multiply those 50 covered seconds. If the declared fixture has no ask at this bin, its fully covered pieces show known zero and its gap remains unknown.

A late replacement image with eventTime 135, availableAt 170 and quantity 1 changes only [170,180). Before cutoff 170 it is absent; [120,160) stays unchanged. The last cell becomes D=6×10+1×10=70, MeanKnown=7/2, band 6. Whole-window observed D becomes 150, K stays 50, MeanKnown=3 and the gap stays hatched. The trader sees an updated final column, not rewritten earlier liquidity. This is availability-aware observation persistence, not a retroactively corrected exchange-time chart.

### Exact final implementation allowlist — only if approved

| Path | Exact responsibility |
|---|---|
| NEW src/book-tiles.mjs | Pure exact interval/bin integration, coverage, aggregation and fixed palette/band calculation; read existing reducers/arithmetic. |
| NEW src/heatmap-panel.ts | Scoped heatmap grid/legend, hover/focus exact evidence, missing/future patterns and shared-clock lifecycle. |
| NEW tests/book-tiles.test.mjs | Independent golden/conservation/boundary/availability/aggregation/palette/checkpoint/restart/crash/corruption tests in guarded storage. |
| NEW tests/fixtures/book-tiles-p02.json | Compatible generic instrument bindings, invented MBP envelopes, literal golden tiles and pinned synthetic coverage/configuration. |
| src/history-contracts.mjs | Add strict optional heatmapConventions and descriptor pin; no new event kinds or changes to existing book/execution semantics. |
| tests/history-contracts.test.mjs | Invalid/absent coverage/configuration, exact bounds/units/caps and legacy-manifest compatibility checks. |
| src/workspace-panel.ts | Mount heatmap only for opted-in fixture; retain existing ladder/footprint/legacy controls and chart safeguard. |
| scripts/browser_history.mjs | Add exclusive --p02-tiles fixture mode/materialization, independent browser assertions/screenshots/demo; retain startup restrictions and descendant guards. |
| PROJECT.md | Scope/delivery/remaining roadmap update. |
| STATUS.md | Concise approval/verification/demo/stop handoff. |
| DECISIONS.md | Agreed conventions, exclusions and exception continuity. |
| docs/DASHBOARD_RESEARCH.md | Actual independent/runtime/browser evidence and limits. |
| docs/DASHBOARD_DESIGN.md | Final implemented calculation/UI/configuration contract and next proposal. |

Four new files, four targeted existing code/test files, five existing documents. **No optional paths.** No book-reducer/history-reducer/book-panel/clock/model/contracts.ts/workspace schema/CSS/server/store/hub/engine/provider/package/lockfile/governing-instruction edits. New CSS is scoped inside heatmap-panel.ts. If implementation needs any excluded path or new protocol, raise that concrete conflict before editing it.

heatmapConventions v1 fields are fixed: version, evidence='synthetic-fixture', timeBasis='available-at', timeOrigin, bucketSeconds, captureStart, captureEnd, pricePolicy='floor-half-open', coverage='declared-fixture-range-only', gapPolicy='withhold-unknown', render='mean-known-fixed-linear-16', instruments. Every manifest instrument gets an entry: quantityUnit='fixture-quantity', priceOrigin, width, lower, upper, intensityCap (raw decimal strings except the unit label). Validate positive width/cap, ordered grid-aligned bounds, safe integer UTC bounds/bucket/origin, complete instrument binding and strict keys. Reject invalid/unknown configuration and refuse unsupported coverage; missing optional conventions retains old ladder/footprint/legacy behavior. Prototype rendering supports the declared small fixture rectangle with safe relative indices and horizontal/vertical scrolling; if a range cannot be rendered safely, fail visibly rather than convert exact prices or truncate source. No instrument/capacity ceiling is introduced as a roadmap limit.

After approval, proposed demo command is the existing installed Node path with scripts/browser_history.mjs --demo --p02-tiles; acceptance --verify --headed --p02-tiles. These flags are **not implemented or launchable yet**. The runner will keep new JSON materialization solely in its owned mirror; old fixture files, current sessions/layouts and shared runtime remain untouched. No new dependencies needed.

### Independent acceptance gates — to run after approval, none claimed passed here

| Gate | Required independent cases/evidence |
|---|---|
| H01 Integral/unit goldens | Literal hand tables for the worked 40/40/120, 200/50/10 and late-replacement 70/150 cases; bid/ask separate, fixed-scale integer oracle independent of production utilities. Assert raw inputs immutable and exact fractional means. |
| H02 Time boundaries | Image/update at left/right edge; cutoff on edge/inside forming bucket; nonzero origin; before first image; capture start/end; multiple receipts/gap+recovery at identical availability have zero artificial duration. Unsafe time arithmetic visibly rejected. |
| H03 Price boundaries | Exact left/right bin edges, numeric lexical aliases, negative floor, off-grid .00005 and unsafe integers; both sides in same bin; within-range conservation and retained out-of-range events. Two same-side levels 2 and 3 held 15 s merge to D=75 and K=15, not K=30. |
| H04 Missing coverage | Before image, sequence mismatch/gap/reset/stale image/conflicting identity, missing conventions, absent price-range coverage; no stale carry or zero fill; valid empty image known zero; recovery leaves earlier hole. Separate unknown versus future versus known zero. |
| H05 Aggregation | Unequal 10/20/30-second holds and quantity changes; aligned time/price coarsening versus independent direct integration; incompatible grid rebuild; covered seconds counted once across prices; separate instruments/units. Colour depends on mean, never bucket length alone. |
| H06 Availability/rebuild | Every integer cutoff of the new pack, full prefix/API checkpoint/base equality, pre-window seed, seek forward/back/held stale epochs. Late old-event-time updates/higher images affect only availability onward; duplicate no effect, conflicts block. Unsupported retrospective receipt corrections stay blocked. |
| H07 Exact palette | Known means 0/2/6, tiny positive, exact thresholds and just-above cap, huge quantity; expected bands 0/4/10/1/16 and endpoint hex values independently authored; 7/2→band 6. Fixed scale identical across cutoff/windows; no colour for unknown/future. |
| H08 Durability/isolation | Test-owned store restart/guarded child before/after-commit crash; corrupt journal/checkpoint retained and blocked, explicit base equality without repair. Node/Python parent/child/grandchild denied sentinel IO and fail-closed guard checks; installed type/build only. No raw test:phase4 or private state. |
| H09 Browser correctness | Fresh main/popout same-source goldens, real DOM quantity-duration/coverage/means and visible bands; independent values not copied from production results. Step/seek 140/150/160/170/180, cross-window play/pause; image recovery doesn't erase gap; price/time labels and separate bid/ask halves. |
| H10 Browser lifecycle/errors | Hover and keyboard-focus exact tooltip/unknown-zero-future labels; forming cutoff, stale pending response clears all cells/evidence/attrs; corrupt checkpoint block/base replay; source switch restores ladder-only/footprint/legacy; close/reopen/redock, reload/named defaults without new timers/subscribers. |
| H11 Browser visual/access | Meaningful page/title, no overlay/unexpected console error; screenshots before/after/gap/main/popout at 1680×1100 and 1024×1000 with pane scrolling. Labels/focus/legend distinguish colour and missingness without relying on hue; document clipping/contrast limits. Physical-monitor and full accessibility acceptance stay open. |
| H12 Regression/preservation/demo | Fresh existing P02 ladder, P01 footprint and S01/legacy browser suites; all guarded units/Python/type/build; byte baselines, old document suffixes, exact allowlist/new paths, unchanged HEAD/index and sentinel hashes. Startup proxy/DNS before browser, owned profile/temp, zero application outbound/unexpected errors; blocked background attempts counted. Exact --demo --p02-tiles command tested/shut down only owned PIDs, with short verification sequence in STATUS. |

Dependent real-market branches cannot pass from these fixtures. No independent numeric or browser heatmap acceptance has run yet. Native compiler/Chrome trust limits, permanent S00 historical preservation exception and early S01 Chrome-egress uncertainty remain explicit and never passed; no retrospective repair/investigation. RAPI corrected logs user-sent October 8, response pending.

### Full roadmap retained

This bounded follow-up would still leave P02/F11/F12 partial: licensed real MBP/MBO and session continuity, queue/order identity, supported execution/cancel/unknown removal causes, pull-stack/book-speed, production heatmap/GPU/cache/performance, depth/profile columns and study validation remain retained. P01 non-time bars/advanced footprints, all 39 proprietary/conventional study records and 95 checks, P03 classic/classified options, full equity/futures/options/extensions coverage, workspace/preset/drawing/capacity/physical-monitor work and later backtesting remain on the roadmap. Independently validated proprietary equivalents require their own purpose/input/formula/validation/difference records; insufficient evidence remains blocked. Journaling remains in scope but implementation deferred. Personal-use licensing still unverified, no new spending/data default unchanged. Providers, credentials, trading, purchases, new dependencies, capacity expansion, deletion/migration, commits and pushes excluded. Approval is required before this exact allowlist becomes an implementation authorization.


<a id="s03-shipped-design"></a>
## S03/P02 first-slice design — exact synthetic MBP and ladder — October 8

**STATUS: PARTIAL.** Kevin accepted S02 and authorized the bounded first MBP slice. Full inventory, proprietary targets, multi-asset coverage and later algorithms are unchanged. This section specifies our own implementation; real exchange, Deepcharts equivalence and full P02 remain unresolved.

New files: src/book-reducer.mjs, src/book-panel.ts, tests/book-reducer.test.mjs, tests/fixtures/book-p02.json. Targeted: history-contracts/reducer and their two tests, workspace-panel.ts, scripts/browser_history.mjs. Documentation: these existing five documents. No allowlist conflict, unrelated edits, dependency/provider/store/server/engine/package change.

| Purpose | Inputs/calculation | Validation/known differences |
|---|---|---|
| MBP state | book-image contains streamId/bookSequence and raw bids/asks; book-update contains stated side/price/absolute quantity. Exact rational numeric price keys; retain original lexical strings. Clone state; replace quantities; zero deletes; sort bids descending/asks ascending and sum exact quantities. | 27 literal independent golden states across four generic asset identities, fixed-five-decimal BigInt sum oracle; off-grid, negative and unsafe values. Positive image levels; nonnegative updates; exact numeric duplicates/invalid fields rejected. No order IDs, tick snapping, exchange depth or removal cause claim. |
| Sequence/quality | Instrument-qualified stream sequence, contiguous updates after image; receipt sequence remains separate. Gap/reset/mismatch/missing sequence/stale image/event-ID collision blocks current projection. Keep prior levels only in retained evidence. Higher same-stream or new-stream authoritative image recovers. | Hand gaps, continued updates, resets, duplicate receipt, stale images, conflicting identities including cross-instrument/quote collision. Empty accepted image yields zero totals; blocked yields null/empty ladder. Images are explicit reconstruction inputs, not conversion of generic latest quotes. No exchange-generation or reconnect race certification. |
| Replay | Apply only availableAt≤cutoff, never sort application by event time. Reuse S01 reducer/checkpoints/store and single workspace clock. | All 381 integer epochs, incremental receipt reduction, all eligible checkpoints/full replay agree. Late event-time 210 update unavailable until 330. Guarded child crash/restart and corrupt source/checkpoint block/retain bytes; explicit base replay doesn't repair. No power-loss/multiwriter claim. |
| UI | Model subscriber displays exact textual ladder and quantities with fixture/own-implementation labels. Every pending/error/stale/source-detached state clears table, evidence and numeric attributes. Current book block shows reason and retained evidence without stale current totals. | 19 fresh headed main/popout checks, pause/seek/step, source changes, close/reopen, named/reload, checkpoint equality and corruption. Red/green denotes stated ask/bid. Each side best-first, not a full merged-price DOM. Existing footprint/legacy behavior separately rerun. Compact panels scroll; no redesign/capacity expansion. |

Contract/schema descriptor adds synthetic-mbp/1; schema/reducer version 1 initial legacy state remains unchanged until book events arrive. Optional bookConventions is explicitly synthetic. The existing hub stays unchanged: --p02 copies approved JSON into only the owned mirror's fixed history-s01.json input after units/build, recording hashes. Immutable manifests pin schema/source/reference/calendar hashes; old differently pinned stores are refused. No private saved state is imported or migration attempted.

The fixture has 25 envelopes and 27 independent expected states. Images/updates cover equities/futures/options/extensions; quantities cannot be pooled across instruments without units/rights. Clock cutoff is shared; each source shows its own book. Candle-only controls are disabled on the book fixture and restored on legacy sources. Existing timeframe control is a candle preference, not a book aggregation rule. Watchlist/tools retain legacy contracts and do not consume MBP levels.

Guarded Node/Python parents/descendants use owned source/temp/storage and closed launch environments; outside sentinel probes pass. Installed compiler and fresh Chrome remain trusted native tools. Proxy is ready before Chrome, permits only the owned hub, refuses external HTTP/CONNECT and removes implicit loopback bypass; DNS/background/sync restrictions apply. No OS-wide native audit claim. [Evidence](DASHBOARD_RESEARCH.md#s03-evidence), [demo/current gate](../STATUS.md#s03-handoff).

**Remaining limits:** P02/F11/F12 partial; no real MBP/MBO/sample rights, queue/order tracking, heatmap, supported removal causes/pull-stack/book speed, DOM columns/profiles or proprietary calculations. No production sequencing/clock-skew, full market calendar/depth, subsecond order, cancellation protocol or record/live equality certified. Large history/bursts, 12/6/3, power-loss/multiwriter and physical-monitor gates open. S00 and early Chrome exceptions remain explicit, never passed. No automatic deletion/repair.

**Next proposed bounded P02 follow-up, not approved:** exact synthetic MBP time/price persistence tiles, with independent golden quantity-duration cells, explicit left-closed/right-open availability intervals and gap/reset/blocked intervals withheld. Visible read-only heatmap prototype consumes the same history/clock, never infers execution/cancel causes. Proposed files: new src/book-tiles.mjs, src/heatmap-panel.ts, tests/book-tiles.test.mjs, tests/fixtures/book-tiles-p02.json; targeted workspace-panel.ts, browser_history.mjs, optional narrowly specified book conventions in history-contracts/test, and these five documents. Acceptance: hand-authored tile integrals/boundaries, no future lookahead, correction/invalidation rebuilding, checkpoint/full equality, main/popout seek/pause and guarded legacy/preservation checks. Exact pixel/intensity conventions and final allowlist need review before implementation. MBO/removal-cause/proprietary/performance/real-data branches remain later separate approvals; S04/P03 and other roadmap families are not started.


<a id="s02-shipped-design"></a>
## S02/P01 first-slice design, conventions and acceptance — October 8

**STATUS: PARTIAL.** Kevin accepted functional S01 with both historical exceptions and authorized this exact bounded slice. The full 95-check/39-study inventory and P01–P03 remain unchanged. This section owns our implemented fixture mathematics and prototype; it does not claim full P01, exact Deepcharts formulas, verified market rules or production execution ingestion.

### Files and integration

New src/execution-bars.mjs owns exact execution validation/order/grouping/OHLCV; src/footprint-math.mjs owns exact bins and side quantities; src/footprint-panel.ts owns a read-only coloured quantity table, bar selection, OHLCV/quality and raw evidence. New tests/execution-bars.test.mjs, tests/footprint-math.test.mjs and tests/fixtures/footprint-p01.json own hand examples, conservation/rebuild/crash/corruption checks. Targeted existing history-contracts/reducer and their two tests add explicit execution/correction kinds; workspace-panel.ts mounts the prototype; scripts/browser_history.mjs adds --p01 fixture materialization/browser acceptance and startup proxy restrictions. Five existing documents updated. No files outside the reviewed source allowlist changed.

The hub remains unchanged. After byte-identical source mirroring, regressions and building, --p01 copies the approved P01 JSON into the mirror's tests/fixtures/history-s01.json, the existing hub's fixed input. fixture-materialization.json records both hashes and the sole owned override. No repository fixture, prior history or private layout is rewritten. The hub pins actual installed/synthetic S00 reference/calendar hashes and the extended schema descriptor; old immutable manifests with different pins are refused, never silently migrated. Without --p01, S01's original fixture and ordinary legacy behavior remain available.

### Calculation contract — our fixture conventions

| Topic | Implemented purpose, inputs and calculation | Validation/differences/limits |
|---|---|---|
| Execution image | execution/execution-correction envelopes carry sequence/id/instrumentId/eventTime/availableAt plus executionId/revision/price/size/side. Identity is instrument-qualified. Revision 0 creates; a strictly higher full replacement revises. Preserve firstSequence as the original tie-break, retain latest sourceSequence/availableAt and all original envelopes. | Raw price/size strings; positive size; stated buy/sell/unknown only. Missing/stale/duplicate/conflicting targets retain original state and explicit conflict. No exchange correction/cancel/reversal protocol claimed. |
| Availability and order | Reduce receipt sequences only when availableAt≤cutoff. Available time is monotonic and ≥event time. Sort current execution images by eventTime, then original firstSequence; ASCII identity fallback is deterministic. A time correction can move membership between bars. | Independent examples cover out-of-order late arrival, ties, before/after correction and cross-bar movement. Whole UTC seconds and original receipt order are fixture choices, not subsecond exchange ordering or session finality. |
| Time bars | start=origin+floor((eventTime−origin)/interval)×interval, end=start+interval; membership[start,end). OHLC uses event order, extrema compare exact rationals, volume=sum active sizes. No empty bars invented. | Fixture default interval 60/origin 0; existing 60/300/900 UI choices recalculate. Pure grouping accepts safe positive integer intervals. UTC bounds fail on unsafe integer output. Empty/missing history and real session boundaries are not invented. |
| Price bins | k=floor((price−priceOrigin)/width); [priceOrigin+k×width, priceOrigin+(k+1)×width). Exact rational division/floor handles negatives and huge values; prices remain unchanged. | Positive exact declared fixture widths: equity 0.5/future 0.25/option 0.05/extension 0.1, origin 0. These are analytical parameters, not verified ticks. Off-grid source prices retain their original values. |
| Side quantities | Sum raw size independently by stated buy/sell/unknown per bin/bar/instrument. Total=buy+sell+unknown; knownDelta=buy−sell; total delta remains null/unknown whenever unknown>0. | Independent fixed-five-decimal BigInt oracle proves quantity conservation for this fixture, including unsafe sizes. No bid/ask/tick-direction/aggressor inference, cross-instrument unit pooling, notional or FX conversion. |
| Numeric/display boundary | S00 decimal/BigInt rational utilities; derived output is exact decimal strings. Original lexical price/size strings remain in immutable journals and active execution images. Footprint cells use text, never floating price/quantity conversion. | Unsupported precision/invalid input fails visibly. Canonical extrema/totals may normalize formatting without changing value. Existing candle chart projection/analytics remain unchanged; no precision recovery upstream. |

Legacy trades and latest quote snapshots remain distinct and are deliberately not auto-promoted into execution images. A retained gap makes completeness unknown; exact conservation covers accepted observed executions, not missing market quantity. Higher revisions replace, rather than add to, original quantity. Mathematical projections rescan active images; incremental receipt-state processing is correct, but no optimized incremental calculation/large-history claim is made.

### Visible behavior and acceptance

The main workspace owns S01's shared history clock; each mounted footprint reads that accepted state with no new clock/timer. During loading/error/stale seeking, table cells, raw evidence and numeric data attributes are cleared. Accepted matching epochs rebuild exact bars/bins in every participating window. Source changes hide the prototype and restore existing candles/replay/overlays/drawings. Unsupported candle-only Fit/overlay/profile/drawing controls are disabled explicitly in the execution prototype. Its bar selector is local to each view; the shared availability cutoff and accepted history survive redock/reopen/reload/named restoration. Existing chart capacity safeguard remains.

17 fresh headed P01 browser checks cover independent golden DOM/bin results, correction availability, cross-window play/pause/seek/step, moving corrections, interval change, stale withholding, full-versus-checkpoint replay, option/extension/huge values, legacy source restoration, lifecycle/named state, compact scrolling and corruption requiring explicit base replay. A separate 15-check fresh S01/legacy browser run preserves existing numeric charts, drawings, ranges, named workspaces and windows.144 Node/223 guarded Python tests, typecheck/build and before/after source/Git checks pass.12 static hand golden states plus 451 integer cutoffs and all eligible intermediate state checkpoints agree; real guarded children crash before/after P01 commit, preserving/withholding uncommitted source or recovering committed source. No real-market acceptance.

Node/Python parents and descendants use the verified guarded mirror/test storage. No raw test:phase4. Chrome starts with fresh profile/temp and a listening proxy permitting **only the owned hub origin**; all other HTTP origins/CONNECT are refused, implicit loopback bypass removed, external DNS/sync/extensions/background networking restricted. browser-network-startup.json records policy before spawn. These are trusted-tool controls, not an OS firewall/hostile-native sandbox. The earlier Chrome-egress uncertainty and S00 historical preservation exception remain unresolved.

[STATUS](../STATUS.md#s02-handoff) owns the exact --demo --p01 command and four-step correction walkthrough; [research](DASHBOARD_RESEARCH.md#s02-evidence) owns run paths/failed-attempt qualifications. Fixture runtime, staging/corruption artifacts, screenshots and logs remain ignored/test-owned; no history deletion or repair.

### Remaining limits and next proposal

Only this S02/P01 first slice is mathematically accepted on fixtures. P01/F06/F09 remain partial: real classified executions/session boundaries, cancellation/reversal protocols, size filters/grouping/imbalance ratios and future-live equality are unverified/unimplemented. Trade-count/volume/delta and Range/Renko/P&F remain in their separately planned later work, with no invented volume/classification. Legacy tools/watchlist do not consume newly projected execution bars. No performance/burst/12/6/3, power-loss, multiwriter or physical-monitor acceptance. No complete calendars/rights/proprietary studies/book/options/trading/journal implementation, capacity expansion, provider access, spending or deletion. No S00/Chrome retrospective repair/investigation.

Next proposed **bounded S03/P02 first slice**, unapproved: synthetic MBP image/update/gap/reset envelopes, exact bid/ask level reduction, independent checkpoint/full-replay golden states and a visible fixture ladder using the existing clock. Proposed files: new src/book-reducer.mjs, src/book-panel.ts, tests/book-reducer.test.mjs, tests/fixtures/book-p02.json; targeted history-contracts/reducer/tests, workspace-panel.ts, browser_history.mjs and these five documents. Acceptance: independent level/quantity states, image/update sequencing and invalidation/gap blocking, no snapshot-as-ordered-history, no lookahead, checkpoint/full equality and fresh isolated main/popout ladder checks with regression/preservation gates. MBO, heatmap, removal-cause/pull-stack/studies, real-data/rights/performance and non-time-bar requirements remain retained for later explicit approvals. No S03 files or implementation were created.


<a id="s01-shipped-design"></a>
## S01 shipped design and acceptance boundary — October 8

**STATUS: PARTIAL.** Kevin approved the exact S01 proposal below after accepting functional S00 with its permanent historical preservation exception. Scope inspection found no conflict. No workspace-shell/schema, provider/engine, package/dependency or governing-instruction edit was needed.

### Shipped behavior and files

Existing server/hub.mjs adds explicitly opted-in fixture history routes; src/contracts.ts and src/replay.ts add optional history/clock ports; src/workspace-model.ts retains one clock per history in the main realm; src/workspace-panel.ts mounts the fixture inspector/controls. New src/history-contracts.mjs, history-reducer.mjs, history-clock.ts, history-inspector.ts and server/history-store.mjs own the generic contracts, pure state math, shared lifecycle, UI and durable fixture storage. New tests/history-contracts.test.mjs, history-reducer.test.mjs, history-store.test.mjs, history-clock.test.mjs, tests/fixtures/history-s01.json and scripts/browser_history.mjs own golden sequences, fault/isolation/browser checks and the repeatable visible demo. Five existing planning documents updated; exact allowlist respected.

The fixture loader pins the installed S00 packs and the synthetic reference/calendar packs actually used, with their combined hashes and versions plus the S01 schema descriptor hash into an immutable manifest. Synthetic qualified instrument IDs map to S00 reference IDs; an extension reference may remain unknown. Asset class descriptors are generic; no ES/NQ or equity/futures/options whitelist. 60-second fixture candles are a current rendering adapter restriction, not a market/class architecture ceiling.

Every envelope has receipt sequence, stable ID, instrument ID, kind, eventTime, availableAt and exact raw data. Availability is monotonic in this contract and cannot precede event time. Corrections carry a full replacement image at a higher revision of the same bar/time; replay applies them only at their later availableAt. Pending/forming market data and clock skew are not certified by these fixtures. Duplicate/conflicting IDs, invalid target/revision, latest snapshots, ordered trades, gaps and resets stay distinct. Source journals retain every envelope, including duplicates/conflicts; reductions never rewrite source.

Storage explicitly receives an owned fixture root. Manifest and journal files are immutable/exclusive; commits publish via fsynced staging and exclusive hard-link publication, with chained commit hashes. Staging artifacts remain retained. A before-commit crash withholds the orphan journal; after-commit restart recovers committed events. Corrupt/truncated/unsupported source or missing commits block visibly. Derived checkpoints pin manifest/source-prefix/reducer/state; seek validates them against the journal. Damaged checkpoints block automatic seeking; explicit replay from the beginning succeeds without deleting/repairing them. No automatic deletion/recovery policy.

One main-realm clock is shared by models bound to the same fixture history. Frame/popout mounts subscribe to that clock; model removal unsubscribes, and the last model disposes timers/requests. Seek increments an epoch and withholds charts until the matching result is accepted; stale replies cannot publish. Pause cancels an in-flight frame and restores the last accepted state. Clock cutoff preferences have a separate versioned browser key bound to the manifest hash; invalid saved bytes are held. Named workspace/drawing storage keeps the existing contracts. Views can switch generically between the four asset-class fixtures and ordinary datasets.

The inspector labels invented fixture values, availability cutoff, revisions and gap/reset evidence. Expanded evidence separates raw ordered envelopes from latest state and exposes eventTime/availableAt, raw exact values and pinned provenance. Derived chart conversion happens on a copy and blocks unsafe values. Existing legacy replay controls are hidden only for history-bound charts; legacy charts keep their original controls. Provider actions are disabled in the isolated fixture workspace; local provider endpoints remain inert. The legacy linking checkbox governs legacy datasets, while S01 fixture charts always share their history clock.

Fixture histories are served only in the owned opt-in workspace context; the ordinary legacy page keeps its original fixture sources/layout and does not receive placeholder history datasets. Workspace bootstrap layout is a separate test-owned file. Referrer context is UI routing only, not a security authorization boundary; the isolated startup namespace/permissions are the containment boundary.

### Accepted checks and demo

[STATUS handoff](../STATUS.md#s01-handoff) contains the exact PowerShell demo command and four-step correction/window walkthrough. scripts/browser_history.mjs --demo builds into a fresh namespace, launches installed visible Chrome with a separate profile and prints an ephemeral 127.0.0.1 URL; Ctrl+C closes only owned processes. --verify --headed runs guarded source-mirror Node regressions, the unchanged verified S00 Python path, typecheck, isolated build and fresh visible browser interactions.

Accepted:131 Node tests;223 Python tests; all 451 integer cutoffs 0–450 compared against eligible checkpoint replay, plus separately authored golden boundary states; real owned child exits before/after commit; corruption/capacity/concurrent-writer failures; shared clock race/pause/lifecycle checks. 15 actual Chrome checks cover correction/no-lookahead, option/extension changes, main/popout control, pause/seek/close/reopen/reload, stale seeks, explicit base replay, exact drawings/named restore, checkpoint-error UI and main-departure timer/subscriber disposal. Desktop 1680×1100 and compact 1024×900 reviewed; headed and headless runs passed.

Node tests use a byte-identical minimal source mirror, installed dependency junction, owned temp and fs permissions. Mandatory startup guards reapply confinement/closed environments to descendants; Python children use only the verified S00 guarded entry point. Parent/child/grandchild Node probes deny 14 synthetic outside-file reads/writes each; Python recursion denies 42 each. Node request/socket/DNS hooks restrict application network to owned loopback. Native add-ons are refused in regressions; installed Vite native compilation is allowed only for the separate owned build, with mapped-drive/config discovery blocked or pinned to scratch. Chrome has a fresh profile, local deny proxy and DNS restrictions. These guard trusted tools/tests, not hostile native code or the entire OS.

### Limits and next proposal

No real-data/provider/right/calendar/study acceptance; no 12/6/3 throughput, physical DPI/monitor/manual gesture certification. Journals/checkpoints are small fixture partitions; seek reads and validates retained source, so large-history indexed-performance acceptance remains outstanding. 60-second safe numeric chart projection is bounded; raw event types/identities are broader. Power-loss/filesystem-failure durability and multiple simultaneous fixture writers across processes are not certified (exclusive publication prevents overwrite, but no multiwriter service is promised). Corrupt artifacts require explicit disposition; no maintenance UI or repair was implemented. Browser/installed native tools are trusted and not an OS-wide IO audit.

Next proposed **bounded S02/P01 first slice**, unapproved: independent fixture executions to exact time bars and price-bin buy/sell/unknown totals, quantity conservation, availability-safe correction/seek rebuild and a visible footprint prototype. Preserve raw values and unknown side; do not infer aggressor or claim Deepcharts equivalence. The broader S02 trade-count/volume/delta and Range/Renko/P&F algorithms remain in the full inventory and require separate complete conventions/acceptance; this first slice would not mark them complete. No S02 files or calculations were implemented.

Proposed S02 files, subject to a separate concrete approval: new src/execution-bars.mjs, src/footprint-math.mjs, src/footprint-panel.ts, tests/execution-bars.test.mjs, tests/footprint-math.test.mjs and tests/fixtures/footprint-p01.json; targeted changes to history-contracts/reducer and their tests for explicit execution-correction identity, workspace-panel.ts for the opt-in fixture view, scripts/browser_history.mjs for its acceptance, and these five planning documents. Acceptance would require separately authored exact OHLCV/bin totals with buy/sell/unknown conservation; no correction before its availability, incremental/checkpoint/full rebuild equality; and fresh isolated main/popout footprint checks plus existing regression/preservation gates. No provider, proprietary formula, additional chart capacity, non-time-bar algorithm or automatic retention policy belongs in that proposal.

<a id="s00-closeout-isolation"></a>
## S00 closeout — descendant isolation contract — October 8

The [investigation](DASHBOARD_RESEARCH.md#s00-first-python-investigation) proves the first run acquired a shared OS ownership lock; [STATUS](../STATUS.md#s00-closeout-review) keeps historical preservation PARTIAL. Only scripts/browser_s00.mjs and tests/instrument-integration.test.mjs were strengthened, with these five planning documents updated. Production UI/engine/provider code was not changed in this review.

The accepted Python runner owns fresh scratch, a minimal byte-identical source mirror, its temp directory and a closed environment. It guards trusted test IO in parent and descendants, including SQLite URI and directory operations, rather than merely blocking requests. Children require the same installed interpreter, explicit startup marker, owned CWD/temp and guarded environment; -S/-I/-E, shell/unmanaged launches and bypass environments are refused. A failed startup guard stops user code. Sentinels are synthetic/test-owned outside the permitted scratch; denial probes never open real credential/provider/log/recorder targets. Artifact retention is explicit; no automatic deletion was added.

Reproduce Python acceptance from the repository with **node scripts/browser_s00.mjs --python-regression**, using the already-installed interpreter (TRADEDESK_INSTALLED_PYTHON may identify its absolute path). This does not install anything. The unchanged npm run test:phase4 is unconfined, outside this edit allowlist and not an approved acceptance path. The guard is a trusted-regression boundary, not a hostile-code/OS sandbox. Normal source tools remain capable of ordinary filesystem IO; future raw commands require their own isolation review.

Actual results:116 Node tests,223 guarded Python tests, TypeScript; parent/child/grandchild42 outside sentinel refusals each; failed startup guard blocks parent and descendant user code; exact source/child payload manifests retained. Prior19-check browser/build evidence remains applicable because this review changed no UI. Its synthetic/headless limits remain; no fresh physical-monitor/capacity or market-session acceptance.

<a id="s01-bounded-proposal"></a>
## Proposed S01 — durable offline history and shared replay clock; unapproved

**Visible outcome:** opt-in fixture histories expose immutable manifests, ordered events versus latest state, explicit corrections/gaps/availability, deterministic seek/rebuild progress and one workspace replay clock across existing chart windows. Current replay/data/layout paths continue working unchanged by default. This foundation supports equities, futures, options and extension classes; fixture instruments and the current chart safeguard are not architecture limits.

**Bounded changes:** versioned asset-neutral history envelopes using S00 qualified identity and exact raw numeric representation; pinned reference/calendar/schema/source hashes and evidence/unknown coverage; fixture-only ingestion into a separate new local history namespace; immutable source journals and versioned derived checkpoints/indexes; deterministic correction/dedup/gap reducers; seek with epoch invalidation and no lookahead; one workspace clock owner with view subscription/lifecycle handoff, distinct from provider ownership. Historical data remains immutable; unsupported/corrupt histories visibly fail or remain withheld, without rewriting originals. Initial persistence uses installed Node filesystem facilities and commit markers/checksums, with bounded batches and explicit capacity failure; no new database/package. No existing engine Store rewrite.

Proposed file allowlist, requiring separate approval:

| Files | Intended change |
|---|---|
| Existing server/hub.mjs | Opt-in local fixture history/seek endpoints in the isolated acceptance namespace; preserve default API behavior and stopped provider paths. |
| Existing src/contracts.ts, src/replay.ts | Add typed versioned history/clock contracts and opt-in adapter; preserve legacy replay behavior. |
| Existing src/workspace-model.ts, src/workspace-panel.ts | Integrate workspace-owned clock subscription/epoch lifecycle and a read-only history inspector for opted-in fixture histories. |
| New src/history-contracts.mjs, src/history-reducer.mjs | Strict manifest/event validation, exact raw values, deterministic pure ordered/latest/correction/gap reducers. |
| New server/history-store.mjs | Owned fixture journal commit/checkpoint/index/seek and recovery validation; no provider/recorder path or deletion. |
| New src/history-clock.ts, src/history-inspector.ts | Workspace replay clock and visible quality/seek/rebuild/error controls. |
| New tests/history-contracts.test.mjs, tests/history-reducer.test.mjs, tests/history-store.test.mjs, tests/history-clock.test.mjs, tests/fixtures/history-s01.json, scripts/browser_history.mjs | Independent golden sequences, fault/lifecycle tests and installed-browser acceptance using the strengthened isolated boundaries. |
| Existing PROJECT.md, STATUS.md, DECISIONS.md, docs/DASHBOARD_RESEARCH.md, docs/DASHBOARD_DESIGN.md | Evidence/results/limits/current authorization and next action. |

**Acceptance criteria:**
1. Hand-authored independent expected states across equity, futures, option and extension fixtures; exact unsafe-size/price strings retained. Unknown market/session rules stay unknown, and fixtures never count as verified market rules.
2. Incremental replay equals full replay and checkpoint seek at every boundary, including corrections, duplicate IDs, conflicting IDs, resets/gaps and separate snapshots/latest state. Availability time prevents future information from leaking after seek.
3. Crash before/after journal commit, truncated/corrupt/unsupported metadata, interrupted checkpoints and injected disk/queue failures preserve original hashes; only committed valid history is published. Failure remains visible; no deletion or “complete” label for missing history.
4. One clock produces matching epochs/cursors across participating existing chart windows; stale seeks are withheld, independent legacy charts stay independent, unsubscribe/redock/close has no timer or subscriber leak. No provider lock is used for replay ownership.
5. Actual isolated browser exercises play/pause/step/seek, quality/errors, child reload/redock and named layout/drawing preservation; golden-state checks accompany visible controls. Existing safeguard remains;12/6/3 throughput is a later separate gate.
6. Existing S00/legacy regressions, typecheck, isolated build/browser and before/after uncommitted/Git preservation pass through reviewed isolation. Fixture data/manifests/runtime remain test-owned; no provider state, credentials, logs or recorder data read.

**Dependencies:** S00 contracts/exact utilities and the corrected acceptance runner, current installed Node/TypeScript/Vite/browser tooling; Kevin's S00 exception disposition and separate S01 approval. Before implementation, pin a hand fixture specifying correction identity, event availability and commit ordering; this is one local contract decision within the slice, not reopening the full product plan.

**Excluded:** provider/live/recorded-session validation or imports of private current history; engine/bridge/credential/ownership changes; proprietary study formulas and P01–P03 analytics/book proofs; DOM/heatmap/options engines; complete exchange calendars/chain discovery; instrument/chart/window capacity expansion; journaling implementation; accounts/trading; dependencies/spending; deletion/retention policy, service/feed changes, SampleOrder rerun, commits/pushes. P02 image/update/reset semantics are representable later; S01 does not claim validated book reconstruction.

Stop for S00 review and separate S01 approval. No S01 files were created or implementation started.

<a id="s00-implemented-behavior"></a>
## S00 implemented behavior and review boundary — October 8

**STATUS: PARTIAL.** Explicit user approval now covers the bounded proposal below, its file allowlist and A01–A08. [STATUS](../STATUS.md#s00-offline-outcome) owns results, preservation/isolation exception and the next review stop. Earlier proposal/planning-only gates remain the dated specification; they do not revoke this later bounded approval or extend it to S01.

The implementation adds config/instruments/reference-v1.json and calendars-v1.json; pure src/instruments.mjs and instrument-calendar.mjs; reusable src/instrument-inspector.ts; two fixture packs, three instrument/calendar/API test files and scripts/browser_s00.mjs. Focused integration edits are contracts.ts, chart-host.ts, main.ts, desk.ts, workspace-panel.ts, hub.mjs and workspace-model.test.mjs. Existing provider/engine/model/layout/tool contracts and dependencies remain unchanged.

Reference contract: schemaVersion1, immutable snapshot/version/hash, opaque product/instrument/continuous-view identity, namespace/venue/symbol aliases with dated provenance/effective unknowns, independent underlying/options fields, arbitrary validated asset-class descriptors and separate unknown capability/rights states. Legacy datasets without venue resolve only one uniquely matching installed provider/symbol record; multiple venue candidates remain ambiguous. No ES/NQ lookup allowlist. Representative reference records do not establish provider availability.

Numeric boundary: bounded decimal strings and normalized BigInt rationals; exact addition/multiplication/serialization, finite safe chart conversion, explicit tick ladder/grid state. Original data is never rounded or rewritten. Chart render validates raw/aggregated OHLCV before replacement; levels/drawings/flow have visible unsafe-value refusal. Source/fixture display policies derive from supported ticks; unknown metadata uses labelled legacy fallback. Readouts retain additional source decimals. Existing floating-point calculations are not replaced; derived renderer/analytics values can expose floating-point tails. Unsupported precision is blocked rather than promoted to complete acceptance.

Calendar boundary: only explicit UTC coverage/open/break/auction entries; source-backed Arca core dates March6/9, October8/30, November2/26/27,2026. Local-to-UTC expectations are checked with installed Intl/IANA; invalid/impossible UTC dates, local ambiguity and overlaps rejected. Unknown outside coverage and for unresolved products; no weekly/holiday/expiry synthesis. Chicago/Berlin/24-hour examples are distinct synthetic fixtures.

GET-only instrument search/id and UTC calendar lookup validate bounded query values and return explicit missing/error states. Search is inspection only; chart source changes retain accepted-generation binding. Normal discovery excludes fixture data; isolated acceptance exposes a labelled opt-in fixture control. The inspector currently shows up to100 matching entries per filter; the API pages larger packs. Separate version1 preferences preserve invalid bytes until explicit reset, with recovery copy; no layout migration or metadata editor.

Actual final acceptance covers ordinary primary, workspace/comparison frames, fractional values, visible candle/drawing conversion errors, field/fixture/unknown evidence, calendar boundaries, keyboard focus, failed/out-of-order source responses, saved named workspace/drawing/range and child lifecycle. Child-page reload follows the existing library behavior: panel returns to main, with the new inspector and model state retained. Main departure closes owned children. Actual browser evidence is desktop/headless Chrome, not physical-monitor/DPI/throughput acceptance. Tools use an empty isolated catalog; existing lifecycle/contract regressions pass, but private installed bundles and user sessions were not opened.

[STATUS](../STATUS.md#s00-offline-outcome) records114 Node/223 Python passes, typecheck, isolated production build and19 browser checks. It also records that the first parent-only Python guard was insufficient for subprocess ownership-lock isolation; that attempt is excluded and shared-lock preservation is unverified. Accepted source-mirror rerun isolates both parent/children. No existing-service restart or main dist replacement.

S01 is proposed next: durable history/shared clock with pinned metadata/calendar versions, canonical reducers/checkpoints/rebuild/quality. Separate concrete proposal/approval required. P01–P03, proprietary studies, journaling, wider capacities, provider/chain acquisition and complete market-rule acceptance are excluded from S00 implementation. Full destination inventory remains unchanged; insufficient data/validation remains blocked.

<a id="s00-implementation-proposal"></a>
## S00 concrete offline implementation proposal - October 8, awaiting approval

**STATUS: PARTIAL.** This section owns the bounded S00 proposal; earlier S00/S01 roadmap descriptions are context. Kevin selected existing feeds, no new data spending before specific options/costs and separate authorization, personal use with licensing eligibility unresolved, twelve instruments/six charts/three child windows as an initial acceptance workload (never product limits), and journaling retained but deferred. These selections do not approve S00 or every engineering default. [Selected defaults](../DECISIONS.md#oct8-selected-defaults), [current RAPI stop](../STATUS.md#oct8-rapi-stop), [reference evidence](DASHBOARD_RESEARCH.md#s00-reference-evidence).

### Visible outcome and exact changes

S00 delivers a shared local instrument/reference registry, exact unit/price utilities, bounded calendar lookup and an accessible read-only instrument inspector/search in the existing ordinary desk and workspace chart controls. Users can inspect identity, price representation, supported contract rules, field provenance and missing prerequisites. Resolved display policies replace the fixed quarter-point format without changing stored prices or calculations. Existing provider/schema limits and chart-count safeguards remain unchanged; the twelve/six/three workload guides later acceptance, not an S00 capacity claim.

1. **Identity and reference contracts:** opaque canonical IDs distinguish products, exact instruments and continuous-view recipes. Source aliases are qualified by namespace/venue/symbol, with validity when known; ambiguous roots return candidates rather than a first match. Equity identity differs from execution venue. Contract month, last trading instant, expiry, settlement and delivery are separate fields; month codes never establish expiry days. Options carry exact underlying reference, expiry identity, right, exact strike, multiplier, exercise/settlement/deliverables and adjustment version when available. Unknown fields remain null with reasons; no universal option multiplier100. Additional classes/units are validated bounded JSON data, not executable extensions or a symbol allowlist.
2. **Field evidence and capability:** each field/group records primary-source, dated-local-observation, synthetic-fixture or unknown status; source reference, verification date, effective range when established, and coverage limits. Fetch date is not effective-from. Provider implementation, dated observed acceptance, current availability, entitlements and licensing remain separate states. Personal use does not establish nonprofessional eligibility. Conflicting/malformed/unsupported packs cannot partially replace a valid snapshot.
3. **Exact price/quantity utilities:** decimal-string input, signed integers/rationals internally, BigInt arithmetic and string serialization for values beyond safe JavaScript integers. Quote unit, quantity unit, currency, effective tick ladder and cash-per-price-unit multiplier are separate. Tick bands are explicit half-open intervals; off-grid values are flagged and retained, never rounded into conformity. Chart conversion requires finite/safe precision checks; unsupported fractional/precision policy is visibly blocked. A synthetic fractional formatter does not certify ZN. Unresolved legacy datasets retain their current display with a visible legacy-policy/unverified-tick badge. These utilities do not rewrite floating-point datasets/analytics.
4. **Bounded calendars:** explicit UTC open/close/break intervals, trading dates, named IANA zone, coverage range and source/version. Lookup returns open, break, closed only within complete known coverage, otherwise unknown. Open-inclusive/close-exclusive; auctions can be separate facts without fabricated executions. No weekday/holiday extrapolation or borrowing NYSE rules for other venues/options. The initial source-backed pack covers NYSE Arca core-session examples on March6/9, October8/30, November2/26/27,2026 only; November26 explicitly closed and November27 core close13:00 Eastern. Reviewed UTC conversions are checked against installed Intl/IANA offsets and recorded in a manifest. Synthetic Chicago/Berlin overnight/break/DST/24-hour cases are test-only. Callers supply UTC instants; ambiguous/nonexistent local-wall-time inputs are unsupported/rejected. Missing zones/coverage/conflicting intervals block that branch.
5. **Offline discovery/inspection:** GET-only /api/instruments searches installed reference data with maximum100 results/page and a64-character search limit; id query resolves exact records. GET-only /api/instrument-calendar accepts exact id/UTC instant. Validate IDs/timestamps, refuse arbitrary paths/regex/URLs and return405 for non-GET. Missing/ambiguous/conflicting metadata gives explicit states while the previous chart stays usable. Inspector selection alone does not load a chart or acquire data; only a separately resolved existing dataset can be loaded. Fixture records are excluded from normal discovery and require labelled acceptance mode. No provider, credential, account or order imports/calls.
6. **Compatible integration/persistence:** same resolver/display adapter for primary/comparison charts and readouts. Apply binding/format only with an accepted dataset generation; failed/out-of-order source loads retain prior identity/format. Proof callers without metadata retain fallback. Preserve OHLCV, UTC aggregation, profile bucket semantics, options maps, existing gap/session labels, drawing coordinates, ranges and tool contracts. Inspector-only filters/selection persist in a separate version1 localStorage key, tradedesk.s00.instrument-inspector.v1. Invalid/unsupported bytes are retained with an explicit error/reset option; no silent overwrite or layout migration. Reference files are immutable/versioned and hashed. No metadata editor/import/updater/pruning.
7. **Isolated acceptance:** proposed TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE=s00-<digits> confines all hub runtime reads/writes to runtime/acceptance/<namespace>, validated before use. This mode returns an offline Rithmic-state stub and refuses action/stop routes; it never reads the real recorder. Default runtime, loopback binding, port and routes remain unchanged outside acceptance mode. Tests use explicit hand fixtures, separate browser origin/profile, and fail on external requests. No current service restart; a separately launched acceptance instance requires subsequent S00 approval.

Full equities/ETFs, futures across exchanges, equity/index/futures options and extension-class direction is represented by these contracts. Existing narrow feed/schema restrictions are preserved until their own slices. Search, missing data, focus and windows cannot authorize/start a provider.

### Reference pack and fixture boundary

Production reference content: existing NQ/ES/QQQ/SPY alias annotations; product/reference descriptors for AAPL, CL,6E,ZN,FGBL,SPX/SPXW and option relationships. Fields unsupported by evidence stay unknown. NQZ6/ESZ6 aliases are dated local observations, not verified current provider listings. Unknown expiry/effective dates are not filled from familiar symbols.

Test content: twelve explicitly identified reference/fixture records exercise discovery; a thirteenth custom class verifies extension without code edits. Synthetic option series/deliverables, fractional quotations, variable ticks, negative prices and24/7 pairs use distinct fixture IDs and never acquire source-backed badges. Twelve records do not imply twelve supported feeds/tradable contracts. No chain/universe manufacture is needed. Unknown historical applicability blocks historical market-rule acceptance while existing replay remains accessible.

### Proposed file allowlist

Paths below are **planned**, not created by this proposal. Focused additive edits must preserve existing content/uncommitted work. Material scope expansion requires revision before implementation.

| Planned paths | Exact role |
|---|---|
| New config/instruments/reference-v1.json; config/instruments/calendars-v1.json | Reviewed non-sensitive metadata and bounded calendar packs with evidence/effective/unknown fields. No captured market prices, accounts or secrets. |
| New src/instruments.mjs; src/instrument-calendar.mjs | Pure shared validation/index/alias/exact unit/tick/format and UTC session lookup; browser/hub reuse. No IO/network/provider imports. |
| New src/instrument-inspector.ts | Accessible reusable read-only search/inspection and independent preference persistence. Render metadata as text. |
| Modify src/contracts.ts | Add reference/evidence/calendar DTOs without mandatory new Dataset/ToolContext fields or API-version change. |
| Modify src/chart-host.ts | Optional display adapter and atomic accepted-context price formatting; retain data/series/ranges/disposal and old callers. |
| Modify src/main.ts; src/desk.ts; src/workspace-panel.ts | Inspector, shared primary/comparison/watch display and accessible labels, generation-safe binding/error badges; retain toolbar/replay/drawings/link/focus/tool behavior. |
| Modify server/hub.mjs | Installed-pack validation, GET-only routes, isolated acceptance namespace; preserve default routes/127.0.0.1/security policy. |
| New tests/fixtures/instruments-s00.json; tests/fixtures/calendars-s00.json | Explicit synthetic cases and independent expected values; never normal datasets/reference truth. |
| New tests/instruments.test.mjs; tests/instrument-calendar.test.mjs; tests/instrument-integration.test.mjs | Schema/evidence/identity/math/calendar/API/isolation/compatibility tests; existing Node discovery includes them. |
| Modify tests/workspace-model.test.mjs | Retain original cases; add source-success/failure/out-of-order binding regressions if a model seam is needed; no production model rewrite. |
| New scripts/browser_s00.mjs | Isolated offline browser checks, external-request denial, saved-state/hash and evidence manifest. Installed tooling only. |
| Modify PROJECT.md; DECISIONS.md; STATUS.md; docs/DASHBOARD_DESIGN.md; docs/DASHBOARD_RESEARCH.md | Actual outcome/checks/limits and evidence, each in its owner; no extra governing document. |

No engine modules, provider/bridge/conformance scripts, dependencies/lockfiles, credential/security files, existing runtime data/layouts, or tool registry/API edits. Shared Node/browser modules suffice for S00 metadata; later Python analytics can consume the same JSON DTO. No second independent Python registry implementation.

### Acceptance tests and gates

| Gate | Independent expectations and pass criteria |
|---|---|
| A01 Identity/extension | Same-name symbols with different venue/source aliases remain distinct; roots/continuous views/exact contracts differ. Options vary by underlying/exact future/right/strike/expiry/adjustment. Equity execution venue separate. Custom class and thirteenth record need no code edits. Missing multiplier/expiry/calendar unknown; fixture search isolated. |
| A02 Evidence/quality | Source-backed NQ tick, dated NQZ6 alias and invented rules have different badges. Unknown effective/rights/availability cannot become true through defaults; implemented parser cannot establish live acceptance. Corrupt/conflicting/duplicate/unsupported packs rejected atomically with last valid snapshot retained. |
| A03 Arithmetic/display | Hand expectations: NQ0.25 x20 =USD5/tick; ES0.25 x50 =USD12.50; CL0.01 x1000 =USD10. Fixture0.00005 x125000 =6.25 cash-units; -1.25 +0.25 =-1.00; invented1/128 increment from110 =110.0078125. String9007199254740993 round-trips, unsafe chart conversion refuses. Fixture bands below1 use0.0001, at/above1 use0.01; boundary1 uses upper band,1.005 flagged and retained. Unknown grid has no asserted validity. Raw OHLCV identical before/after formatting. |
| A04 Calendars | Arca source-backed examples: March6 UTC14:30-21:00, March9 UTC13:30-20:00, October8/30 UTC13:30-20:00, November2 UTC14:30-21:00, November26 closed, November27 UTC14:30-18:00. Open included/close excluded, auction separate. Uncovered December/date returns unknown. Synthetic overnight trading dates, Chicago/Berlin DST mismatch and breaks use hand UTC expectations. Missing zone/local ambiguity/conflicts reject. No complete futures/options calendar claim. |
| A05 API/isolation | Bounded GET paging/id/calendar; unknown404, invalid400, non-GET405. Reject paths/oversized filters/prototype-shaped input; unsafe text never executed. Namespace traversal/wrong pattern refused; all reads/writes/state probes isolated and provider actions refused. Default routes/binding unchanged. Deny hooks/sentinels detect outside-runtime writes, provider/credential/account/log IO and external HTTP. |
| A06 Compatibility/persistence | Old datasets, layouts, named workspaces and tool contracts load unchanged; unresolved metadata never rejects them. UTC bars/SMA/options/profiles and ordered/latest behavior unchanged, existing chart safeguard retained. Inspector reload works; corrupt/unknown-version bytes preserved, missing reference unresolved. Original layout/data/drawing coordinates/ranges survive source/format changes and detach/redock. |
| A07 Browser/windows | Actual isolated / and /workspace.html: inspect source/fixture/blocked states, dynamic decimal formats and fractional inspector, accepted/failed/out-of-order source changes, accessible keyboard focus/errors and child reload/redock/main-close. Test up to existing permitted three charts; no claim of six-chart/twelve-instrument throughput. External request fails acceptance. |
| A08 Regression/preservation | New Node tests, then npm test, npm run typecheck and npm run build. Existing offline Python unittest suite with provider/credential IO denied, no SDK build/run. A07 browser checks. Before/after HEAD/index and hashes for all pre-existing work outside edits; focused diff review inside edited files. Generated acceptance bundles/profiles/logs/manifests ignored. Whitespace/local-link checks; no commit/push/source archive access. |

**Pass levels remain distinct:** schema/math/fixture acceptance; source-backed reference-field acceptance; preservation/current-functionality/browser acceptance. Passing one never certifies all rules/calendars/series, licences, live availability or full desk capacity. Unsupported fields/markets remain visible and blocked. S01 later pins these metadata versions into durable history/replay manifests; S00 does not rewrite histories.

### Dependencies, exclusions and approval boundary

Dependencies: existing installed Node/TypeScript/Vite/Lightweight Charts/Dockview/Python/browser test tooling; reviewed packs and working Intl/IANA checks; isolated browser/loopback acceptance. No installation/upgrade. Missing authoritative metadata can stay unresolved without new spending. Intl offsets do not establish holidays. Sparse explicit coverage is intentional until independent expansion. Formatting precision and stale binding are material regression risks, addressed by A03/A06/A07.

Excluded: S01 store/reducer/replay redesign; P01/P02/P03 and proprietary calculations; six-chart expansion; provider/parser expansion; chain discovery; automatic futures roll/continuous adjustment; complete holiday/expiry synthesis; FX conversion; session aggregation; journal/import/account/trading features; metadata editor/updater; deletion/retention enforcement; provider calls/retries/purchases/credentials; SampleOrder rerun; existing-service restart; commit/push. Existing feeds does not override stopped Rithmic/conformance.

**Approval requested:** bounded offline S00 with this allowlist and A01-A08, existing dependencies only and zero new spending/provider activity. Later approval authorizes implementation/isolated acceptance only, not S01/later slices or provider/operator actions. This update is planning only. Stop for review without reopening other planning choices.

# Dashboard design

Latest planning scope: [full multi-asset proposed specification](#multiasset-plan) supersedes historical narrow research exclusions as a destination only; no implementation approval.

## Current documentation stop point - 2026-10-06

[STATUS current stop point](../STATUS.md#current-stop-point) owns completed reviewed checkpoints aca9314e38b258a782677299ecfe58f7dedb3ecd and e29764b0834c811a4cdc6a7662d1ce21d6100ce5, bounded acceptance, limitations and next action. Normal operation remains offline/recorded. Actual Rithmic is stopped at719145 awaiting [conformance response](PROVIDER_ADAPTERS.md#rithmic-conformance-correspondence); SDK delivery and technical acceptance are complete. The October 6 14:42 UTC approval covers documentation reconciliation only, without a new commit, push, provider restart or Slice 3/default-route promotion.

> Historical/superseded: the chronological records below preserve original approvals, evidence and pending-review/checkpoint/SDK-wait wording. The linked current stop point supersedes those pending actions. Historical provider acceptance grants no renewed credential/provider authorization; operational commands remain references requiring separate action-time authorization.

Latest Slice 2 supplement - 2026-10-06: [approved bounded implementation](../DECISIONS.md#workspace-slice2-decision) brings UI07 tool instances and UI08 read-only diagnostics into the isolated Dockview workspace alongside charts/watchlist. Generic tool panels resolve runtime catalog entries, have independent stable instance/settings identities, and consume designated-primary state/events; focus does not alter context. Named browser-local snapshots preserve panel identities/settings and Dockview positions/tab relationships. Version 1 migrates to version 2; missing tools stay recoverable, invalid/unsupported layouts/libraries retain bytes, failed named loads retain current state. Main owns lifecycle and closes children; saved externals restore docked. Legacy named layouts, UI09 reports, default-route promotion and cross-origin/export/sync remain later work. [STATUS](../STATUS.md#workspace-slice2) owns verdict; [R10](DASHBOARD_RESEARCH.md#r10) owns raw evidence. Earlier Slice 2 deferred wording below remains historical.

Multi-window selection correction: toolbar Panel target follows tab/iframe pointer or focus activation, while tool/data context remains designated-primary. Existing external-panel requests focus that child; pending duplicate requests are withheld. Distinct panels have independent windows, and child return/close does not move siblings. Native selection plus two-chart/three-mixed-window/main-close restoration is now included in isolated browser regression after a real user found the previous explicitly selected-target tests missed stale toolbar selection. [R10 evidence](DASHBOARD_RESEARCH.md#r10); focused review/user recheck pending, no actual live/conformance claim.

Final Slice2 gate supplement: independent correction review and bounded actual Chrome8757 acceptance at14:21–14:27 UTC are complete. Named arrangements/one-minute and five-minute intervals/committed tool settings, three simultaneous chart/tool/diagnostics windows, repeat focus, independent return and named docked restoration passed with exact original browser-storage restoration. Stress, mixed-DPI/physical-monitor and exhaustive-focus coverage remain unclaimed; no new live/conformance acceptance. Older pending-review/recheck wording above describes earlier checkpoints. [STATUS](../STATUS.md#workspace-slice2) records subsequent explicit14:27:43 local-checkpoint approval and its exclusions; [R10](DASHBOARD_RESEARCH.md#r10) records actual versus synthetic evidence. No push/provider action follows.

Documentation baseline: 2026-10-05 America/Chicago (Central). This document records implemented behavior, rules, candidate feature entries, roadmap and acceptance. [STATUS owns current state and the only current backlog](../STATUS.md#current-state); [PROJECT owns scope](../PROJECT.md#current-scope); [DECISIONS owns approved choices](../DECISIONS.md#current-decisions); [RUNBOOK owns operations](../RUNBOOK.md#current-operations).

Later [Slice 1 approval](../DECISIONS.md#workspace-slice1-decision): separate `/workspace.html` reuses UI01–UI06 functions in UUID chart/watchlist models and destination-realm views with designated-primary context, isolated versioned origin-local persistence and non-destructive legacy chart/watch/drawing import. [STATUS](../STATUS.md#workspace-slice1) owns verified limits; [R08](DASHBOARD_RESEARCH.md#r08) raw evidence. Existing UI07 tools/UI08 diagnostics/UI09 reports stay on original surfaces; full named migration/default promotion/tool panels deferred. Three-chart Slice 1 safeguard is not destination ceiling. Portability/server revision policy is later work; this storage is not legacy runtime named layouts. Proof's physical reports do not certify new-route DPI/heap acceptance. Approval does not promote unrelated feature backlog entries.

Rithmic dependency update: SDK email arrived with RApiPlus.NET 13.7.0.0 location; package/plugin compatibility/rights review pending, not downloaded/validated. Earlier email-wait candidate text is historical; STATUS owns current gate. No provider operation follows.

Slice 1 review correction: seek must capture user intent before pause/render; partial drawings belong to panel/source epoch/instrument/contract and expire on load attempts; comparison capacity includes pending admissions and cancels stale completion after removal/disposal. Three P2 findings fixed; [STATUS](../STATUS.md#workspace-slice1) owns current re-review verdict and [R08](DASHBOARD_RESEARCH.md#r08) records actual regressions. Earlier implementation/pass evidence is bounded and does not override review findings.

## Purpose and boundaries

Support a local data-only desk for inspecting charts, comparing instruments and reviewing sourced session/options context. Record actual implemented behavior separately from ideas and approved slices. October 5 documentation approval authorizes this specification and research structure only. Offline startup/export remains independent of providers/credentials; bounded historical Schwab acceptance and the Rithmic SDK wait retain [STATUS limits](../STATUS.md#provider-boundary). No trading/order routing, live deployment, paid service, cloud publication, GitHub setup, push or deletion is approved here. Preserve historical provenance and explicit unknowns; platform inspiration is not a commitment to replicate every feature.

<a id="workspace-architecture"></a>
## Approved workspace architecture direction - 2026-10-05 Central

The [approved principle](../DECISIONS.md#workspace-principle) is to design toward Kevin's full desired workspace with durable extension boundaries and transparent cost/complexity/rework tradeoffs. Delivery may be incremental without treating a minimalist design, fixed presets or today's three-chart layout as the permanent destination. This rule does not approve every flexibility requirement, choose a framework or authorize implementation. [R05](DASHBOARD_RESEARCH.md#r05) preserves the discussion, including Grok's five-zone reference, which is not an adopted design or Kevin's proposal.

Future architecture must distinguish a layout description (positions, sizes, tab/dock relationships if required, active/focus/link state) from each panel's behavior/settings and from shared data/history/events. Use stable panel instance/type identities; define ownership of settings versus transient/data state. Saved workspace descriptions must be versioned, with validated restoration and a defined migration/unsupported-version policy before implementation approval. Do not embed market data or credentials in workspace layout. Concrete schemas, APIs and framework remain TBD.

Requirement supplement - 2026-10-05 Central: Kevin desires multi/separate windows. Window lifecycle, monitor placement/recovery, main-window closure and restore behavior remain under discussion; linked pop-outs closing with the main window has not been accepted. [R06](DASHBOARD_RESEARCH.md#r06) owns engineering findings, official candidate sources and the proposed offline proof. This records the desired capability, not framework selection or approval to install/implement/test it.

Later supplement - 2026-10-05 14:15 Central: Kevin approved the [bounded offline Dockview proof and main-close rule](../DECISIONS.md#dockview-proof-decision), superseding the preceding pending main-close/proof authorization. The isolated route implements two chart frames plus watchlist, free docking/tab/split/resize/pop-out/return controls, one main replay owner and independent validated versioned storage. This is a proof surface, not a change to UI01-UI09 or an approved full integration. [R07](DASHBOARD_RESEARCH.md#r07) owns evidence/gaps; [STATUS](../STATUS.md#dockview-proof-slice) owns partial verdict/next action.

Before any integration decision, complete native child mouse/crosshair/focus/resize, two simultaneous windows through main refresh/close and restore, repeated lifecycle/heap checks, actual popup permissions, main minimize/background, physical mixed-DPI/monitor transitions and browser invalid/missing-panel recovery. Hidden chart tabs currently retain one view/subscription; removal destroys the view and pauses that panel replay. Pan/zoom state is held by the owner; different window widths can change visible logical span through chart resize behavior. This proof policy is not the final generic panel lifecycle contract. No session/finality/provider acceptance follows.

Later acceptance supplement: STATUS/R07 record independent browser confirmation of simultaneous windows/main refresh-close/owner refusal/schema recovery and the range fix. The proof now preserves explicit logical ranges across resize while retaining separate default-fit mode and withholding zero-size initialization/capture; the preceding width-drift wording describes the earlier implementation. Final-code tests include four reloads, three pop-out/return/reload cycles and zero-width recovery. Native child gestures/focus/resize, main minimize/background, actual popup permissions, physical mixed-DPI/missing-monitor and heap checks remain manual. Completed scenarios remain regression requirements for future integration.

User-reported acceptance supplement: STATUS/R07 now record pop-out/move to the other monitor, pan/wheel zoom/crosshair/resize/sharpness, return retaining zoom/position, reopen and responsive child with main minimized as working on the user's setup. Those key hands-on scenarios are no longer awaiting user checks. This supports the Dockview foundation candidate, not approved full integration. Stress/heap, permission-policy permutations, missing-monitor recovery and measured mixed-DPI behavior remain limits; no separate exhaustive keyboard/focus acceptance was reported. No additional user checklist is requested now.

Define a panel extension interface for creation/mount, configuration, state/history/event context, settings serialization, layout notifications, removal/disposal and failure status. New panel types should use that contract rather than require unrelated chart/layout rewrites. Account for tool API compatibility; today's tools share primary replay context, so active-panel context is not already supported or approved. Tab/dock visibility policy, subscription/observer disposal, stale async loads and reconstruction on restore require explicit lifecycle decisions. Keep layout focus/order and controls accessible by keyboard, retain an honest failed-panel placeholder/state, and contain panel rendering errors without claiming a security sandbox for trusted same-origin bundles.

Mode, freshness/reference time and completion/coverage remain independent per panel and overlay. Global workspace summaries must not collapse them into one Replay/Live/Stale/Unverified choice. Equity/futures session definitions remain separate from display timezone; drawing/link scopes must respect instrument/contract identity and valid mappings; actual finalized levels must remain distinguishable from approximate profile/saved proxies/unverified observations. These rules apply to any eventual arrangement, not just Grok's reference.

### Extension acceptance direction

For an explicitly approved workspace implementation, demonstrate moving a watchlist through the layout boundary without changing chart behavior code; adding a chart through the panel interface without rewriting layout composition; and adding another panel type through the defined interface without a static host registry edit/rebuild merely to install a tool. If heterogeneous docking/tabbing is adopted as a requirement, demonstrate a chart, watchlist and tool/report panel docking/tabbing under one layout contract. Validate save/restore of adopted positions/relationships and panel settings with stable identities, version handling, missing/incompatible/failed panel behavior and retained data-context truth. These are future acceptance expectations, not claims that such capabilities exist today; exact docking, chart capacity and multi-monitor/window extents are TBD.

Acceptance should also cover keyboard/focus/accessibility, resize/visibility transitions, lifecycle/disposal and failure recovery without unrelated panel/data loss. Compare required extension cases against up-front cost, maintenance and migration limits before choosing an approach. A later redesign can still be necessary; the objective is fewer avoidable rewrites and lower time/usage cost, not zero-rework guarantees or immediate delivery of every feature. [General acceptance](#acceptance), [pending requirements](../STATUS.md#workspace-requirements).

## Moving an idea into a feature

Research lives only in [DASHBOARD_RESEARCH.md](DASHBOARD_RESEARCH.md#research-process), with dated IDs, sources and open questions. A research idea becomes a **proposed** feature here only after its user problem, bounded behavior, dependencies and acceptance are stated, with a link to its research ID. **Approved for implementation** requires explicit user approval of that particular slice; record the approval date/scope and link its STATUS backlog entry. Implementation evidence then moves the feature to **implemented**, stating actual acceptance limits. Documentation approval on October 5 approves these documents and tracking only; it approves no candidate implementation. Deferred ideas remain research or deferred entries, never implicit commitments.

<a id="baseline"></a>
## Current UI baseline

Inventory is source-inspected; this documentation slice did not launch a browser or rerun prior acceptance.

| Feature ID | Implemented today | Source / limits |
|---|---|---|
| UI01 | Primary candlestick, SMA 10 and volume chart; source/instrument selection; 1/5/15-minute aggregation; OHLCV readout | [main.ts](../src/main.ts), [chart-host.ts](../src/chart-host.ts). Current shared price format is hardcoded to 0.25; see F01. |
| UI02 | Play/pause, next bar, reset, seek, 1x/4x/8x; source/time/quality/gap readouts | [main.ts](../src/main.ts), [replay.ts](../src/replay.ts). Minute-observation replay, not original tick playback or verified completion. |
| UI03 | Up to two comparison charts in addition to primary; independent cursors by default, deliberate replay-time linking | [desk.ts](../src/desk.ts). Comparison timeframe, fit/remove, step/reset/seek; linking withholds unavailable history. |
| UI04 | Comparison saved legacy GEX/ETF-futures price projections; approximate profile POC/VAH/VAL; loaded-slice levels; known CVD component | [desk.ts](../src/desk.ts), [analytics.mjs](../src/analytics.mjs). REST/archive session and options truth withheld; unknown aggressor stays unknown. Not every overlay is implemented on the primary chart. |
| UI05 | Comparison horizontal and two-click trend drawings, scoped to panel/dataset; clear drawings | [desk.ts](../src/desk.ts), [chart-host.ts](../src/chart-host.ts). Persisted annotations, not a full drawing/editing suite. |
| UI06 | Watchlist reorder/hide/reset; current and named local layouts | [desk.ts](../src/desk.ts), [server/hub.mjs](../server/hub.mjs). Watchlist reflects loaded replay state; single-operator layouts, no tab-conflict management. |
| UI07 | Refresh trusted local tool catalog; add/configure/remove; independently built installation/update/rollback and failure placeholders | [tools.ts](../src/tools.ts), [contracts.ts](../src/contracts.ts), [session-summary manifest](../tools/session-summary/manifest.json). Tools currently share primary replay context. New installs need no static registry edit or host rebuild. |
| UI08 | Read-only saved offline pipeline diagnostics | [main.ts](../src/main.ts), [server/hub.mjs](../server/hub.mjs). Saved reports, not live provider monitoring. |
| UI09 | Manual local prep/review HTML, JSON and Markdown | [engine/prep.py](../engine/prep.py), [local_brief.py](../scripts/local_brief.py), [RUNBOOK](../RUNBOOK.md). Separate generated reports; not an integrated dashboard panel. |

Recorded inputs include bounded NQ/ES/QQQ/SPY fixtures, saved Schwab REST captures and the owned four-dataset/3420-observation futures history sample. Preserved larger archives are not automatically chart-ingested. [History scope](HISTORY_SAMPLE.md) and [capture scope](SCHWAB_CAPTURE.md) retain exact evidence. Existing recorded GEX uses saved legacy near2_10 maps; full_45d_80 and near2_40 definition audits do not imply those maps are implemented as current chart overlays.

<a id="rules"></a>
## Layout and interaction rules

Current layout: primary chart and replay controls with an adjacent trusted-tool area, comparison/watchlist/layout controls below, and saved diagnostics in a disclosure. Up to two comparison panels have independent cursors unless deliberate linking is selected. Drawings/overlays are comparison-panel features; generated prep/review reports remain separate from the dashboard. [UI01-UI09](#baseline) records implemented placement; this section does not approve a redesign.

For future proposals, specify placement, keyboard/accessibility behavior, persistence scope and information hierarchy before implementation approval. Keep active instrument/contract/timeframe and source/time/quality/gap context visible; distinguish actual displayed identity from pending selections. Retain the previous honest identity on failed source loads, and withhold linked history/options before availability. Proposed formatting and accessible-label work is scoped by F01/F02. Avoid hiding stale/missing/incomplete/corrected state behind decorative chart elements; corrected-data interaction and any new panel arrangement are TBD per feature. Research one workflow at a time, then use the explicit promotion process above.

## Rendering and data rules

Native Lightweight Charts use today is candle/line/histogram series, series markers, price lines, scales, coordinate conversion and chart lifecycle. The app computes SMA, aggregation, GEX, approximate profile and flow; it owns symbol/source search choices, timeframes, replay, drawing interactions, watchlist, controls and layout persistence. Current trend drawings use line series; horizontal drawings use price lines. Native panes/primitives and custom series/plugins are rendering options to evaluate, not evidence that a complete study/drawing/workspace product is supplied by the library. TradingView's [official product comparison](https://tradingview.github.io/lightweight-charts/docs/product-comparison) distinguishes Lightweight Charts rendering from application-owned data, indicators, interactive tools and surrounding UI. [R02](DASHBOARD_RESEARCH.md#r02) separates the core release from separate plugin research.

Future footprint, TPO, DOM, heatmap or depth/MBO views would require both rendering work and accepted data contracts. They are unimplemented candidates; preserved files do not establish reconstruction or entitlement. Trusted same-origin tool bundles are unsandboxed. New backend capabilities may need deployment; data-intensive tools must consume reviewed host state/history/event contracts rather than embed provider access or static host registration.

Keep provider source time, receipt time, replay availability, candle x coordinate and verified completion separate. Candle x is minute start. REST replay availability is receipt time; archive start-plus-60 navigation is artificial and never completion evidence. Latest quotes/state remain separate from ordered observations/trades/corrections. See [current time semantics](../DECISIONS.md#time-semantics).

Prep requires explicit allowed close kind, boolean final=true, completion source/time, exact contract and full finalized minute coverage with valid receipt/asof ordering. REST/archive observations alone cannot supply it. [engine/prep.py](../engine/prep.py) and [finality acceptance](#acceptance) define the boundary. A cash-reference calendar does not establish full CME Globex/holiday/clearing dates. Actual contract expiry/roll, equity extended hours, futures overnight, corrections and recovery require separately reviewed evidence.

Options require explicit universe/selection, native Greek/model lineage, OI effective date, expiry convention, source/receipt/availability and ETF/futures quote identity/freshness. Saved ratios are distinct from options-computation spot. Tick flow requires known aggressor evidence; depth requires accepted snapshots, ordering, gaps and recovery; MBO reconstruction needs its own identity/schema/rights acceptance. Provider/session dependencies are owned in [PROVIDER_ADAPTERS](PROVIDER_ADAPTERS.md), [SCHWAB_CONNECTION](SCHWAB_CONNECTION.md) and [STATUS](../STATUS.md#provider-boundary), not copied into a second operational plan.

<a id="features"></a>
## Proposed feature entries

Role owners below are proposed responsibilities, not assignments. These entries are not approved for implementation. The STATUS backlog is authoritative for the four separate future slices.

### F01 - Instrument-aware price precision

- **ID:** F01.
- **Name:** Instrument-aware display precision and minMove.
- **Trading problem:** A shared 0.25 price step misrepresents ETF display granularity while NQ/ES require quarter-point ticks.
- **Status:** Proposed; documentation/tracking approved, implementation not approved.
- **Interaction / placement:** Primary and comparison chart price scales/readouts follow the displayed instrument on source changes and layout restore; exact formatting scope TBD during bounded implementation review.
- **Research links:** [R03](DASHBOARD_RESEARCH.md#r03).
- **Required data:** Active instrument/contract identity and existing OHLC values; NQ/ES 0.25, QQQ/SPY 0.01 display policy.
- **Licensing / cost:** No new provider purchase proposed; existing chart attribution applies. Additional licensing/cost, if any, TBD before scope expansion.
- **Dependencies:** Current chart wrapper, source identity and layout restore; explicit [slice approval](../STATUS.md#slice-precision).
- **Rendering ownership:** Lightweight Charts native priceFormat/minMove configuration; official plugin: none proposed; custom primitive/series: none proposed; app UI: chooses instrument policy and readout formatting.
- **Missing / stale / incomplete / corrected behavior:** Unknown identity must not silently select another instrument's policy; exact fallback TBD. Preserve existing quality/gap/finality withholding. Corrections retain source values and use the same instrument policy; never round stored OHLC.
- **Acceptance:** Independent decimal/tick expected values; primary/comparison source switches, timeframe and reload browser checks; source OHLC unchanged.
- **Owner:** Proposed frontend chart maintainer, not an assigned person.
- **Priority:** Proposed first offline implementation group; relative scheduling TBD by user.
- **Decision reference:** [STATUS B01](../STATUS.md#slice-precision); explicit implementation decision pending, not the October 5 documentation approval.
- **Exclusions:** Provider calls, data normalization/price rounding, new instruments/tick-policy research and library upgrade.

### F02 - Dynamic accessible primary-chart label

- **ID:** F02.
- **Name:** Accessible label follows displayed chart identity.
- **Trading problem:** An NQ-only accessible name gives an incorrect instrument context after a source change.
- **Status:** Proposed; documentation/tracking approved, implementation not approved.
- **Interaction / placement:** Accessible name on the primary chart includes displayed instrument/contract/timeframe; comparison-label changes outside this slice are TBD and not implied.
- **Research links:** [R03](DASHBOARD_RESEARCH.md#r03).
- **Required data:** Current successfully displayed dataset identity/timeframe and retained identity on failed/delayed loads.
- **Licensing / cost:** No new licensed data or paid service proposed; additional costs TBD only if scope changes.
- **Dependencies:** Source-generation guard, replay state, layout restore and explicit [slice approval](../STATUS.md#slice-accessible-label).
- **Rendering ownership:** Lightweight Charts native rendering unchanged; official plugin: none proposed; custom primitive/series: none proposed; app UI: DOM accessible-name update.
- **Missing / stale / incomplete / corrected behavior:** Failed/pending sources retain the displayed identity; missing identity fallback wording TBD. Preserve separate stale/gap/finality disclosures. Corrected values do not mislabel instrument identity; correction announcements TBD, not part of this slice.
- **Acceptance:** NQ/ES/QQQ/SPY label on initial load, successful switch, timeframe/layout restore, failed/delayed switch; browser accessibility/keyboard checks.
- **Owner:** Proposed frontend accessibility maintainer, not an assigned person.
- **Priority:** Proposed first offline implementation group; relative scheduling TBD by user.
- **Decision reference:** [STATUS B02](../STATUS.md#slice-accessible-label); explicit implementation decision pending.
- **Exclusions:** New chart layout, a complete accessibility redesign, comparison label expansion, provider/data changes and plugin installation.

### F03 - Core chart-library evaluation

- **ID:** F03.
- **Name:** Evaluate Lightweight Charts 5.2.0 to 5.2.1.
- **Trading problem:** Relevant patch fixes may improve hover/source replacement/scale behavior; applicability to this desk needs evidence before changing the dependency.
- **Status:** Proposed evaluation; evaluation and any subsequent upgrade both await explicit scoped approval.
- **Interaction / placement:** Current charts/replay/drawings stay in place; evaluation observes existing interactions. No new user control proposed.
- **Research links:** [R02](DASHBOARD_RESEARCH.md#r02).
- **Required data:** Existing independent test fixtures and recorded offline datasets; no new provider data required for evaluation.
- **Licensing / cost:** Review core license/attribution compatibility before any approved upgrade; paid/plugin licensing and cost TBD if later proposed, not included here.
- **Dependencies:** Package/lock, TypeScript wrapper, lifecycle/source replacement paths and explicit [evaluation approval](../STATUS.md#slice-charts-evaluation).
- **Rendering ownership:** Lightweight Charts native core is the evaluation target; official plugin: separate release, none installed/proposed by this slice; custom primitive/series: compatibility review only if used; app UI: regression checks for existing interactions.
- **Missing / stale / incomplete / corrected behavior:** Existing source-failure/withholding/quality behavior must remain intact; shorter replacement datasets and corrected/replaced observations must not cause chart errors or expose future data. Additional correction scenarios TBD in evaluation plan.
- **Acceptance:** Official patch/types/API/attribution review and retain-versus-upgrade decision; if upgrade separately approved, package/lock together, typecheck/build and independent chart/replay/drawing/source-replacement/resize/disposal regressions.
- **Owner:** Proposed frontend dependency maintainer, not an assigned person.
- **Priority:** Proposed bounded evaluation in first offline group; ordering TBD by user.
- **Decision reference:** [STATUS B04](../STATUS.md#slice-charts-evaluation), [existing dependency decision](../DECISIONS.md#dependency-decision); no upgrade approved.
- **Exclusions:** Automatic version bump, plugin installation, migration to another TradingView product, provider work and redesign.

### F04 - Incremental chart-workflow exploration

- **ID:** F04.
- **Name:** Explore chart organization, studies/drawings and review context.
- **Trading problem:** TBD with user: select one concrete friction in UI01-UI06 or the separate UI09 review workflow before choosing a solution.
- **Status:** Candidate research direction, not an approved implementation or prototype.
- **Interaction / placement:** TBD after selecting one workflow; proposed chart/panel/control placement and keyboard/persistence behavior must be specified before promotion.
- **Research links:** [R01](DASHBOARD_RESEARCH.md#r01).
- **Required data:** TBD per chosen workflow; prefer existing accepted offline inputs where sufficient.
- **Licensing / cost:** TBD per inspected platform/example/library; no paid service commitment.
- **Dependencies:** User workflow selection, dated source/example, bounded proposal, rendering/data ownership and explicit approval before implementation/prototype work.
- **Rendering ownership:** Lightweight Charts native: TBD; official plugin: TBD; custom primitive/series: TBD; app UI: TBD. Evaluate each explicitly rather than assuming a complete chart application is provided.
- **Missing / stale / incomplete / corrected behavior:** TBD per workflow; existing honest identity, stale/missing withholding and correction/finality distinctions are mandatory constraints, not permission to invent data.
- **Acceptance:** Research identifies the user problem and source limitations; a proposed feature specifies behavior, placement, dependencies and independent/browser acceptance before approval. Exact values/interactions TBD.
- **Owner:** Proposed product/design owner, not an assigned person.
- **Priority:** Candidate after initial documentation/clarity review; precise priority TBD by user.
- **Decision reference:** [Research promotion process](DASHBOARD_RESEARCH.md#research-process); no implementation decision exists.
- **Exclusions:** Platform-wide clone, all studies/drawing tools, live/provider work, paid purchase and implicit approval of prototypes.

### F05 - Data-dependent order-flow/options exploration

- **ID:** F05.
- **Name:** Explore tick/profile/depth/order-flow and options context.
- **Trading problem:** TBD with user: choose a specific observation question that accepted trade/depth/options evidence can answer.
- **Status:** Deferred candidate; no implementation/reconstruction/provider approval.
- **Interaction / placement:** TBD separately for each selected visualization; chart overlay, pane or research panel must be chosen explicitly.
- **Research links:** [R01](DASHBOARD_RESEARCH.md#r01), [R04](DASHBOARD_RESEARCH.md#r04).
- **Required data:** Feature-dependent accepted ticks/aggressor/identity, depth snapshots/sequence/MBO, options universe/Greeks/OI/expiry/quotes and session/finality lineage; exact schema TBD. Preserved bytes alone are insufficient.
- **Licensing / cost:** SDK/redistribution/data rights, entitlement and provider/plugin costs TBD; no spending or service commitment. Rithmic review awaits SDK email.
- **Dependencies:** Accepted data reconstruction/contracts, provider/session/recovery evidence where needed, performance limits and explicit bounded feature approval.
- **Rendering ownership:** Lightweight Charts native: TBD per visual; official plugin: TBD; custom primitive/series: TBD for data-specific rendering; app UI: TBD for controls/context. No automatic DOM/footprint/heatmap capability assumed.
- **Missing / stale / incomplete / corrected behavior:** Withhold unsupported/unverified conclusions; show known/unknown side and gaps, preserve partial observations and correction lineage. Feature-specific freshness, correction/rebuild and recovery policy TBD before approval.
- **Acceptance:** Independently checked reconstruction/calculations and known/unknown boundaries, gaps/corrections/recovery/performance tests plus browser inspection of approved interactions; exact expected values and thresholds TBD.
- **Owner:** Proposed market-data/analytics owner with frontend rendering owner; neither role assigned.
- **Priority:** Deferred until data/rights/acceptance gates are met; ordering TBD by user.
- **Decision reference:** [Provider boundary](../STATUS.md#provider-boundary), [design acceptance](#acceptance); feature decision pending.
- **Exclusions:** Order routing/accounts, fabricated aggressor/depth/session truth, unapproved provider calls/purchases, bulk ingestion and promises to implement every inspiration platform.

Preservation duplicate-entry metadata hardening is an infrastructure backlog slice, [P3](../STATUS.md#slice-preservation-p3), not a dashboard feature. UI01-UI09 align this feature inventory with code and historical milestones; UI07 is the separate runtime tool catalog, not a product roadmap registry.

## Roadmap

1. Documentation review, then separately approved offline clarity/accessibility/instrument-format slices F01/F02 and dependency evaluation F03.
2. Incremental research into a chosen chart/study/drawing/layout workflow, then a bounded proposal; no platform-wide feature commitments.
3. Sourced session/options/prep integration only after completion, calendar, contract, freshness and lineage gates are accepted.
4. Separately authorized provider/session/recovery acceptance. Rithmic waits for SDK/license/schema/rights/entitlement review; Schwab bounded prior acceptance does not establish ongoing readiness.
5. Separately scoped tick/depth/order-flow candidates after data reconstruction and performance acceptance. AI/paid/cloud/GitHub work remains deferred, not authorized here.

<a id="multiasset-plan"></a>
## Full multi-asset analytical desk - proposed specification, October 7

Approved **planning scope**, not implementation: entire non-trading feature coverage of Deepcharts Pro + DeepDOM + DeepGamma Institutional across equities, futures across exchanges, options and extensible other asset classes. ES/NQ are representative acceptance instruments only. Exclude execution/copier/account-changing risk actions. Journal/risk analytics require separately approved inputs; no automatic account access. Future Schwab trading remains an idea. Research/entitlement distinctions and v16 PDF provenance live in [R11](DASHBOARD_RESEARCH.md#r11); exact undocumented formula equivalence remains unverified. Existing F01-F05/UI01-UI09/B01-B04 retain identity and historical scope. This plan expands the destination beyond historical F04/F05 narrow exploration/exclusions; it does not promote any entry to approved implementation.

### Feature-family matrix

Every row is **proposed**; Current column describes existing partial code, not complete parity. Stable F06-F19 IDs extend the current feature template. Data dependencies are gates, not authorizations.

| ID / family | Current code support | Missing implementation | Required data | Proposed acceptance | Unresolved question |
|---|---|---|---|---|---|
| [F06](#f06) Ordinary and non-time charts | Candle/time aggregation, SMA; [chart](../src/chart-host.ts), [minute contract](../src/math.mjs) | Tick/volume/range and other researched aggregation variants; trade correction rebuild, multi-asset price scales | Canonical trade/quote events, venue sizes/ticks/session rules | Independent OHLCV/threshold fixtures, boundary/correction cases and live/replay equality | Exact bar variants, threshold/split policies? |
| [F07](#f07) Drawings and chart inspection | Horizontal/trend annotations; [chart](../src/chart-host.ts) | Editing/hit testing/undo, full researched drawing catalogue, hover statistics/timeframe overlays | Stable coordinates, exact instrument/time identity, indicator inputs | Save/edit/undo and cross-window/timeframe round trips; keyboard and precision checks | Which drawing/hover inventory and persistence scope? |
| [F08](#f08) Studies and alerts | SMA/limited analytics; [analytics](../src/analytics.mjs) | VWAP/envelopes, full study catalogue, pressure/exhaustion/V-Tracker/NQ Effort/Deep Trades equivalents, rule alerts | Trade/bar/quote/depth sources per study; versioned explicit formulas | Independent expected values; alerts fire once per defined event, no lookahead, stale input refusal | Proprietary formula availability; exact alert transports? |
| [F09](#f09) Footprints and profiles | Approximate OHLCV profile/partial CVD; [analytics](../src/analytics.mjs) | True trade-at-price footprints, imbalances/statistics, bid/ask/delta/volume and TPO profiles | Trades with known/unknown aggressor, session/time filters; exact TPO definition | Price-bin totals conserve volume; known+unknown conservation, session/DST/reset and corrections | Classification evidence, bin/tick and value-area conventions? |
| [F10](#f10) Tape and trade bubbles | Recorded print price/size; [bridge](../scripts/rithmic_bridge/Worker.cs) | Tape, trade hover, big-trade/bubble filters, grouping and burst indicators | Trade identity/time/size/side and correction flags | Independent filtered/grouped totals, no duplicates, loss/gap state visible under load | Grouping and late/corrected-print policies? |
| [F11](#f11) Read-only DOM and order profiles | Live DBO cache; [projection](../engine/rithmic_live.py) | Price ladders, MBP path, MBO filters, multiple reorderable independent profiles | Book snapshots/deltas/order IDs; implied/aggregation capabilities and tick ladder | Independent level sums after image races/deletes/size-absent updates; no false ready across gaps | Venue depth limits and order/market-maker fields available? |
| [F12](#f12) Heatmap and pull/stack | Durable depth events, no heatmap renderer | Time-price liquidity tiles, pull/stack, book speed, historical multisymbol views | Ordered MBP/MBO deltas, accepted resets/history coverage; execution/cancel evidence | Deterministic book/tiles across seek/restart; cancel versus execution remains unknown when unsupported | Depth history retention, intensity and pull/stack model? |
| [F13](#f13) Advanced MBO signals | Reconciliation only; [book](../engine/rithmic_live.py) | Iceberg/stoprun/reload/absorption/liquidity-scan/regime and related derived studies | Venue lifecycle semantics, linked prints/depth and validation labels | Adversarial expected-sequence cases and reference observations; publish confidence/limitations | Which exact formulas/data can substantiate hidden-liquidity/stop inference? |
| [F14](#f14) Options profiles, GEX and classified flow | QQQ/SPY REST/Greeks and GEX proxy; [REST](../engine/schwab_rest.py), [GEX](../src/analytics.mjs) | Multi-asset chains/profiles, repricing/expected-move/hedging models; Institutional classified SPX flow/history | Licensed complete chains/trades/quotes/Greeks/OI metadata; participant open-close classes where claimed | Independent model units/signs/expiry checks; licensed classification reconciliation, as-of replay without lookahead | Provider/budget/rights, SPX classes and historical delivery; proprietary model definitions? |
| [F15](#f15) Shared replay, backtesting and patterns | Bar replay, event Store; [replay](../src/replay.ts), [Store](../engine/recording.py) | Shared multisymbol event clock, seeks/checkpoints, pattern editor and analytical auto-backtester | Historical ordered data/calendar/corrections, versioned rule definitions | Seek equals full replay; deterministic multi-symbol results, no future availability leakage; missing intervals explicit | Pattern language, result/fill-simulation assumptions and history depth? |
| [F16](#f16) Journal imports and metrics | Separate offline review/prep, no journal import engine | User-authorized import, matching/dedup, tags/review and observational risk/performance metrics | Separately approved user files or read-only account-derived inputs; schemas/fees/FX | Independent trade matching/PnL examples, duplicate import idempotence; provenance and redaction | Import formats and permission; realized/unrealized and FX conventions? |
| [F17](#f17) Instrument discovery and multi-asset identity | Explicit local instruments/dataset IDs | Search/discovery, adapter aliases, canonical instrument registry and capability-driven availability | Venue/currency/tick/lot/multiplier/expiry/type metadata; corporate actions where relevant | Ambiguous symbols refused; aliases map exact venue/contract; no cross-asset rounding leakage | Supported initial venues, asset extensions and metadata source? |
| [F18](#f18) Sessions, calendars and rollovers | Limited cash-reference calendar/session keys; [prep](../engine/prep.py) | Venue calendars, extended/overnight sessions, expiry/roll and equity corporate-action policies | Time zones/DST/holidays/trading dates/adjustment histories; explicit continuous-series policy | Independent holidays/DST/early-close/roll/split cases; depth always actual contract | Calendar authority, roll trigger and historical adjustments? |
| [F19](#f19) Workspace, pop-outs, themes and templates | Dockview/named layouts/tools; [workspace](../src/workspace.ts) | Scale verified limits, semantic app themes, chart/indicator presets separate from workspaces, shortcut/column/pane configuration | Versioned layouts/presets, renderer instances, shared subscription ownership | Independent presets/workspace migration; popout theme/state/focus/return, corrupted saved-state refusal | Window/chart limits, template portability and agreed performance workload? |

### Proposed architecture and proof roadmap

1. **Adapters and canonical identity:** capability metadata per venue/instrument/provider/entitlement, distinguishing prints/aggressor/BBO/MBP/MBO/sequence/history/classified-options support and depth coverage. Canonical IDs must carry or reference asset class, venue, currency, variable tick table, lot/volume units, multiplier, exchange timezone/session/calendar, expiry/settlement and corporate-action rules as applicable; preserve raw symbols and exact contracts. No fixed ES/NQ/QQQ/SPY architectural allowlist. Provider sessions/credentials stay backend-owned with explicit manual authorization.
2. **Events and history:** versioned trade/quote/book/option/status/correction events retain source/receipt/availability time, true source sequence versus local ordinal, identity confidence and completeness. Partition/index ordered history, define correction lineage and replay checkpoints; retain separate latest projections. Current Store/256-event HTTP tail/full-event reopen are bounded baselines, not the production depth-history path. Subscription manager shares upstream feeds across windows; view closure/unsubscribe and operator stop are distinct, independently tested lifecycles.
3. **Deterministic shared replay/analytics:** one replay clock with explicit exchange ordering and cross-stream tie policy, availability-aware seeks and checkpoint reconstruction. Aggregators/profiles/options/rules consume the same live/replay canonical events. Pure versioned analytics run away from UI where profiling warrants; worker transfer/batching, cancellation and bounded memory are proposed. Pattern backtests cannot imply broker execution; any hypothetical fill/slippage model needs explicit assumptions and separate acceptance.
4. **Rendering and workspace:** retain Dockview, versioned layouts and shared ownership. LC remains ordinary chart/overlay host; use custom primitives/series or specialist Canvas/GPU renderers for dense footprints/heatmap/DOM/options profiles. Rendering consumes projections/tiles, not provider credentials. No native LC footprint/heatmap or arbitrary GPU throughput claim. Coordinate/crosshair/price/time linking, stale/gap/correction overlays and semantic themes must work across destination windows. Chart/indicator presets are independently versioned from whole workspaces; seven shortcuts/profile columns/lower panes are v16-inspired proposals, not an approved full redesign.
5. **Truth states:** stale, delayed, missing, unavailable, aggregated, partial, gap/rebuilding and corrected data remain visibly distinct. Unknown aggressor/classification is retained, not guessed as fact; reconnect snapshots do not certify missing trades. Indicator invalidation/recalculation and historical correction behavior must be explicit. Current hardcoded tick size and three-chart/twelve-tool limits must be verified/reworked before scaling.

Production-bound proofs **proposed, require separate approval**:

| Proof | Functional test | Production workload and measurable targets |
|---|---|---|
| P01 true footprint | Independent price-bin/buy/sell/unknown totals, correction and session boundaries; live-versus-replay equality | Representative equity and actual futures from multiple venues plus non-time aggregation; agreed peak/burst rates, duration, bins, windows/charts, latency percentiles, memory/CPU and loss thresholds **TBD before approval**. Synthetic tests are not provider acceptance. |
| P02 depth heatmap/replay | Image/delta races, cancels/executions/unknown removals, gaps and seek hashes; shared multisymbol replay equality | Agreed MBP/MBO depths and bursts, history duration, tile resolution, simultaneous popouts, target frame rate/latency and memory/restore budgets **TBD**; test alternative renderers with same workload. Do not claim lossless exchange depth absent source evidence. |
| P03 options profiles | Independent Greeks/GEX units/signs/expiry/as-of/coverage calculations; licensed classified flow reconciles with reference categories | ETF and index representative chains including classified SPX when entitled, strike/expiry counts, minute refresh/history duration, multiwindow load and freshness budgets **TBD**. Chain estimates cannot stand in for participant classes. |

Sequence is a proposed dependency roadmap, not a reduced product scope: resolve inventory/formula/data rights -> agree canonical contracts/workload -> separately authorize P01/P02/P03 -> independent review -> phased feature-family implementation -> cross-family/multiwindow/endurance acceptance. No purchases/prototypes/implementation are approved by writing this roadmap. Open decisions: initial venues and metadata/calendar authorities, provider/history/classification rights and budget, exact derived-study definitions, layout and preset interaction, workload/thresholds, journal input permissions and acceptance priority. Keep unavailable proprietary/data pieces explicit; do not promise exact equivalence or silently omit a family.

### Structured proposed entries

The matrix above owns current support, missing work, data, acceptance and open questions per ID; entries below retain the existing16-field feature format without repeating that evidence. Proposed role owners are not assignments.

<a id="f06"></a>
### F06 - Ordinary and non-time charts

- **ID:** F06.
- **Name:** Ordinary and non-time charts.
- **Trading problem:** Provide the non-trading analytical workflow in the F06 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Main canvas/independent profile columns/lower panes as appropriate; keyboard and hover behavior to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Canonical trade/quote events, venue sizes/ticks/session rules.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent OHLCV/threshold fixtures, boundary/correction cases and live/replay equality; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f07"></a>
### F07 - Drawings and chart inspection

- **ID:** F07.
- **Name:** Drawings and chart inspection.
- **Trading problem:** Provide the non-trading analytical workflow in the F07 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Main canvas/independent profile columns/lower panes as appropriate; keyboard and hover behavior to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Stable coordinates, exact instrument/time identity, indicator inputs.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Save/edit/undo and cross-window/timeframe round trips; keyboard and precision checks; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f08"></a>
### F08 - Studies and alerts

- **ID:** F08.
- **Name:** Studies and alerts.
- **Trading problem:** Provide the non-trading analytical workflow in the F08 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Main canvas/independent profile columns/lower panes as appropriate; keyboard and hover behavior to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Trade/bar/quote/depth sources per study; versioned explicit formulas.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent expected values; alerts fire once per defined event, no lookahead, stale input refusal; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f09"></a>
### F09 - Footprints and profiles

- **ID:** F09.
- **Name:** Footprints and profiles.
- **Trading problem:** Provide the non-trading analytical workflow in the F09 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Main canvas/independent profile columns/lower panes as appropriate; keyboard and hover behavior to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Trades with known/unknown aggressor, session/time filters; exact TPO definition.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Price-bin totals conserve volume; known+unknown conservation, session/DST/reset and corrections; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f10"></a>
### F10 - Tape and trade bubbles

- **ID:** F10.
- **Name:** Tape and trade bubbles.
- **Trading problem:** Provide the non-trading analytical workflow in the F10 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Main canvas/independent profile columns/lower panes as appropriate; keyboard and hover behavior to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Trade identity/time/size/side and correction flags.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent filtered/grouped totals, no duplicates, loss/gap state visible under load; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f11"></a>
### F11 - Read-only DOM and order profiles

- **ID:** F11.
- **Name:** Read-only DOM and order profiles.
- **Trading problem:** Provide the non-trading analytical workflow in the F11 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Book snapshots/deltas/order IDs; implied/aggregation capabilities and tick ladder.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent level sums after image races/deletes/size-absent updates; no false ready across gaps; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f12"></a>
### F12 - Heatmap and pull/stack

- **ID:** F12.
- **Name:** Heatmap and pull/stack.
- **Trading problem:** Provide the non-trading analytical workflow in the F12 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Ordered MBP/MBO deltas, accepted resets/history coverage; execution/cancel evidence.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Deterministic book/tiles across seek/restart; cancel versus execution remains unknown when unsupported; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f13"></a>
### F13 - Advanced MBO signals

- **ID:** F13.
- **Name:** Advanced MBO signals.
- **Trading problem:** Provide the non-trading analytical workflow in the F13 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Venue lifecycle semantics, linked prints/depth and validation labels.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Adversarial expected-sequence cases and reference observations; publish confidence/limitations; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f14"></a>
### F14 - Options profiles, GEX and classified flow

- **ID:** F14.
- **Name:** Options profiles, GEX and classified flow.
- **Trading problem:** Provide the non-trading analytical workflow in the F14 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Main canvas/independent profile columns/lower panes as appropriate; keyboard and hover behavior to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Licensed complete chains/trades/quotes/Greeks/OI metadata; participant open-close classes where claimed.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent model units/signs/expiry checks; licensed classification reconciliation, as-of replay without lookahead; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f15"></a>
### F15 - Shared replay, backtesting and patterns

- **ID:** F15.
- **Name:** Shared replay, backtesting and patterns.
- **Trading problem:** Provide the non-trading analytical workflow in the F15 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Historical ordered data/calendar/corrections, versioned rule definitions.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Seek equals full replay; deterministic multi-symbol results, no future availability leakage; missing intervals explicit; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f16"></a>
### F16 - Journal imports and metrics

- **ID:** F16.
- **Name:** Journal imports and metrics.
- **Trading problem:** Provide the non-trading analytical workflow in the F16 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Separately approved user files or read-only account-derived inputs; schemas/fees/FX.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent trade matching/PnL examples, duplicate import idempotence; provenance and redaction; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f17"></a>
### F17 - Instrument discovery and multi-asset identity

- **ID:** F17.
- **Name:** Instrument discovery and multi-asset identity.
- **Trading problem:** Provide the non-trading analytical workflow in the F17 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Venue/currency/tick/lot/multiplier/expiry/type metadata; corporate actions where relevant.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Ambiguous symbols refused; aliases map exact venue/contract; no cross-asset rounding leakage; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f18"></a>
### F18 - Sessions, calendars and rollovers

- **ID:** F18.
- **Name:** Sessions, calendars and rollovers.
- **Trading problem:** Provide the non-trading analytical workflow in the F18 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Time zones/DST/holidays/trading dates/adjustment histories; explicit continuous-series policy.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent holidays/DST/early-close/roll/split cases; depth always actual contract; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="f19"></a>
### F19 - Workspace, pop-outs, themes and templates

- **ID:** F19.
- **Name:** Workspace, pop-outs, themes and templates.
- **Trading problem:** Provide the non-trading analytical workflow in the F19 matrix row across applicable asset classes.
- **Status:** Proposed; existing partial support is identified in the matrix, full feature implementation not approved.
- **Interaction / placement:** Dedicated configurable panel/tool; linking, keyboard and saved-state scope to specify before approval.
- **Research links:** [R11](DASHBOARD_RESEARCH.md#r11), including applicable official inventory and PDF evidence.
- **Required data:** Versioned layouts/presets, renderer instances, shared subscription ownership.
- **Licensing / cost:** Applicable data/history/derived-use rights and provider budget TBD; no purchase authorized.
- **Dependencies:** Proposed canonical contracts, truth states and production-bound proofs above; exact prerequisite subset/implementation approval TBD.
- **Rendering ownership:** LC native only where it fits; custom series/primitive or specialist renderer for dense views; app owns controls and lifecycle. Choice/performance TBD, no automatic plugin dependency.
- **Missing / stale / incomplete / corrected behavior:** Apply explicit truth states above; withhold unsupported conclusions, preserve unknowns/gaps and recompute from correction lineage. Feature-specific policy TBD.
- **Acceptance:** Independent presets/workspace migration; popout theme/state/focus/return, corrupted saved-state refusal; numerical production targets TBD against agreed workload, plus browser/keyboard/multiwindow acceptance.
- **Owner:** Proposed data/analytics and frontend product roles; not assigned.
- **Priority:** Proposed dependency-roadmap ordering; user priority/slice approval TBD.
- **Decision reference:** [Accepted planning scope](../DECISIONS.md#multiasset-planning); no implementation approval.
- **Exclusions:** Execution/copier/account-changing risk actions, automatic account access, unsupported exact proprietary equivalence and unapproved provider/purchase work.

<a id="multiasset-behavior-checklist"></a>
## F06-F19 behavior checklist - October 7 planning expansion

**STATUS: PARTIAL.** Current official public pages and the user's local v16 PDF were inspected for this expansion. Everything below remains **proposed**. Checkboxes indicate future acceptance, not implementation progress. Source-backed means an observable behavior or inventory item is documented; it does not establish a usable feed, formula equivalence, licence, performance or our implementation. Full non-trading coverage remains the destination across equities, futures, options and extensible markets. ES/NQ are test representatives. Applicable capability limits must be explicit per venue/instrument; unsupported data must not be fabricated to make a feature appear universally available.

Evidence codes: **D** = behavior described in an opened official article; **V** = directly observed in the supplied PDF; **C** = catalog/marketing inventory, detailed behavior or formula still unresolved; **P** = proposed TradeDesk contract/acceptance policy, not a vendor claim. Evidence links are collected beside each family; [R11 audit](DASHBOARD_RESEARCH.md#r11-behavior-audit) owns source and visual provenance. A D or V entry can still have an unpublished formula. Current partial support remains in the original matrix; no checkbox claims a new capability.

Every accepted behavior needs an independent numeric or interaction example, explicit input capability, formula/version, missing/stale/gap/correction policy, persistence scope and live/replay agreement where applicable. A menu item alone cannot pass acceptance. The user has accepted independently validated equivalents under the [proprietary-study decision](../DECISIONS.md#proprietary-equivalents): keep every proprietary target, document purpose/inputs/calculation/validation/differences, label the result as our implementation and mark insufficient data or validation **blocked**. This settles the acceptance rule, not any formula or implementation approval. Exact vendor equivalence remains unresolved and must not be claimed.

### F06 - Chart construction and controls

Sources: [Price Settings](https://www.deepcharts.com/helpcenter/article/price-settings), [Chart Window](https://www.deepcharts.com/helpcenter/article/chart-window). The source's ambiguous parameter text and session-time example are not normative aggregation/calendar definitions.

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F06.01 | Second, minute, daily, weekly and monthly bars; selectable history window. | D. P: define exchange-aligned boundaries, empty periods and forming/final/corrected states; fixture totals must agree with event availability. |
| [ ] F06.02 | Trade-count, volume and absolute-delta bars. | D. P: decide threshold crossing and oversized-trade handling; preserve original trade identity and total volume. Delta construction requires supported side evidence. |
| [ ] F06.03 | Range, Renko, target/reversal Vol Bars and point-and-figure. | D. P: define gap handling, reversal, wick/body and multi-brick rules; no invented executed prices or volume at skipped prices. |
| [ ] F06.04 | Select tick-based versus minute-based history, with a visible precision distinction. | D. P: minute history must not pass tick-footprint or intrabar-order acceptance. Rebuilds preserve original source lineage. |
| [ ] F06.05 | Line, candle, OHLC, body-only and hidden price series; optional delta coloring and volume width. | D. P: presentation changes do not change source numbers or study inputs. |
| [ ] F06.06 | Current-price line, bar progress/countdown, previous-close change and session-start markers. | D. P: countdown applies only to a defined timed boundary; non-time bars expose progress. Missing reference close or halted session is explicit. |
| [ ] F06.07 | Independent horizontal/vertical pan, scale resize, fit and return-to-latest; optional follow mode. | D. P: follow is a view choice; seek/pan never starts a provider or changes another view's clock without deliberate linking. |

### F07 - Drawings and inspection

Sources: [Chart Window](https://www.deepcharts.com/helpcenter/article/chart-window), [v16 enhancements](https://www.deepcharts.com/changelog/v16), PDF pp. 3, 11-14.

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F07.01 | Horizontal/vertical lines, rays, trend/parallel lines, rectangles, text, Fibonacci retracement/projection and price fans. | D. P: exact anchor semantics, hit testing, edit/delete, keyboard action and undo/redo must be specified for each object. |
| [ ] F07.02 | Draw a custom time/price profile; save reusable drawing styles. | D. P: selection coordinates map to exact instrument/time units; changing the viewport must not silently move anchors. |
| [ ] F07.03 | Copy compatible drawings between charts and import/export annotation files. | D. P: instrument/contract/adjustment incompatibility is refused or explicitly transformed; migrations retain originals. |
| [ ] F07.04 | Local and linked crosshairs, zoom selection and detached inspection readout. | D. P: same-instrument links use exact coordinates; cross-instrument links need an explicit mapping and unavailable-time behavior. |
| [ ] F07.05 | Candle OHLCV/trade counts, study values and execution detail on hover. | D/V. P: expose source/as-of/quality; unavailable trade-side/order details stay unknown. |
| [ ] F07.06 | Higher-timeframe candle overlay, highlighting and vertical overlay; extend prior values and limit visible overlay candles. | D/V, PDF pp. 11-12. P: forming higher-timeframe data differs from completed data; replay must not reveal the eventual high/low early. |
| [ ] F07.07 | Optional analytical reward/risk measurement from user-defined points. | D catalog includes buy/sell calculators; P proposes measurement only. Journal/account inputs and exact calculator behavior require a separate decision; execution remains excluded. |

### F08 - Studies, input composition and alerts

Sources: [indicator catalog](https://www.deepcharts.com/helpcenter/indicators), [Deep indicator catalog](https://www.deepcharts.com/helpcenter/deepindicators), [input types](https://www.deepcharts.com/helpcenter/article/different-types-of-input), [VWAP Envelopes](https://www.deepcharts.com/helpcenter/article/vwap-envelopes), [Deep Delta](https://www.deepcharts.com/helpcenter/article/deep-delta), [V-Tracker](https://www.deepcharts.com/helpcenter/article/deep-v-tracker), [Effort](https://www.deepcharts.com/helpcenter/article/deep-m-effort-(nq)), [IVB](https://www.deepcharts.com/helpcenter/article/deep-m-ivb), [Deep Wall](https://www.deepcharts.com/helpcenter/article/deep-wall).

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F08.01 | Independent instances, add/remove/hide/reorder, upper/lower pane placement, styles, names and value labels. | D Chart Window. P: hiding, disposal and shared subscriptions have distinct policies; incompatible restored instances retain settings. |
| [ ] F08.02 | Select price/bar, volume, execution-count, aggregate-trade, order-derived or other-study input where supported. | D. P: raw executions, aggregate grouping and MBO-derived values must have different contracts; study dependency cycles are refused. |
| [ ] F08.03 | Moving-average family and conventional oscillators/channels in the inventory register below. | C, names verified in catalog. P: each variant needs its own smoothing, warm-up, denominator and correction examples; SMA does not establish family coverage. |
| [ ] F08.04 | Rolling VWAP envelopes and session/anchored VWAP as distinct configurations. | D rolling minutes/days and deviation/percentage modes; session VWAP documented by v16; anchored workflow in chart feature page. P: agree volume weighting and variance estimator. |
| [ ] F08.05 | Classic/filtered delta, up to four enabled size ranges, threshold lines and range markers. | D Deep Delta. P: overlapping ranges must not be summed as disjoint categories; retain unknown-side volume. |
| [ ] F08.06 | Acceleration, slowdown/exhaustion, pressure/absorption levels, intensity and invalidation controls. | D V-Tracker observable modules; underlying detector definitions unresolved. P: versioned signal rules, confirmation timing and gap invalidation required. |
| [ ] F08.07 | Effort-style directional zones/average, Wall-style passive absorption and opening-range statistical projections. | D named proprietary studies. Vendor Effort targets NQ/40 Range; Wall targets ES. P: applicability/calibration stays instrument-specific without limiting the whole product. Exact models/reference outputs unresolved. |
| [ ] F08.08 | Chart/drawing/study conditions produce local sound, popup and an inspectable event record. | D local sound/popup; P alert history, debounce, rearm and replay suppression. External delivery, if desired, needs a separate choice/authorization. |
| [ ] F08.09 | Session/auction/gap/divergence/confluence/imbalance/swing and speed studies in the register. | C/D inventory. P: define confirmed versus provisional swing signals and hindsight revisions; no signal claims based only on its vendor name. |

Inventory register for F08.03/F08.09: each semicolon-separated name is a separate future acceptance item; this compact list does not collapse them into one study. Catalog-only formulas/settings remain open. [Official chart catalog](https://www.deepcharts.com/helpcenter/indicators).

| Group | Individually retained study targets |
|---|---|
| Conventional | Aroon Oscillator; Aroon Up/Down; ADR Target; ADX; ATR; Awesome Oscillator; Bollinger Bands; Chaikin Accumulation/Distribution; CCI; Donchian Channel; Ichimoku; Inverse Cyber Cycle; Keltner Channel; KST; Linear Regression; MACD; Momentum; Moving Average; Parabolic SAR; Pivot Points; Price Movement Levels; ROC; Regression Channel; RSI; Standard Deviation; Stochastic; Super Trend; Super Trend Difference; Tillson T3; William%R; Zig Zag. |
| Auction/context | Absolute Levels; Auction Gap Tracker; Confluence Identifier; Divergence Detector; FVG Identifier; Gap Detector; Important Levels; Session Marker; Session Imbalance; Shift Candle; Swing Point; Volume Swing; Volume/Delta Sprint. |
| Flow/inspection, owned by the relevant family | Bar POC; Dynamic POC; Delta % Highlight; Delta Bar; Delta Cumulative Candlestick; Delta Cumulative Histogram; Imbalance Rejector; Imbalance Tracker; Ratio Highlight; Speed of Tape; Speed of Tape (Instant); Stop Spotter; Unfinished Auction; Volume; Market Statistics; On Candle Stats; Overlay Chart; Overlay Symbol; Annotations Overlay; Text on Chart. |

Separate individual help pages must be audited before approving these catalog-only implementations. Candlestick Bar, Price Chart Settings, indicator layout, timeframe overlays and Templates/Workspaces are mapped to F06/F07/F19 rather than counted as missing studies. The register is an auditable public-catalog baseline, not proof that every installed product/version has been inventoried.

### F09 - True footprints, volume profiles, TPO and statistics

Sources: [Deep Print](https://www.deepcharts.com/helpcenter/article/deep-print-(footprint%C2%AE)), [Deep Profile](https://www.deepcharts.com/helpcenter/article/deep-profile), [Profile Values](https://www.deepcharts.com/helpcenter/article/deep-profile-values), [TPO](https://www.deepcharts.com/helpcenter/article/market-profile), [Deep Stats](https://www.deepcharts.com/helpcenter/article/deep-stats), Deep indicator catalog (Swing/Profile variants).

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F09.01 | Per-price volume, bid/ask, delta and delta-plus-volume footprints; boxes or histograms. | D. P: buy + sell + unknown conserves executed volume; order-book input is visibly separate from executed flow. |
| [ ] F09.02 | Manual/automatic tick grouping, size filters, numeric formats, zero display and independent text/background colors. | D. P: rendered aggregation never changes canonical prices; reveal grouped bin boundaries and filtered totals. |
| [ ] F09.03 | Imbalance/dominant-side highlights and threshold/zero policies. | D. P: explicitly choose diagonal versus same-price comparison, zero denominators and stacking rules; verify small independent examples. |
| [ ] F09.04 | Total, bid/ask, delta and combined profiles; latest, multiple, composite, visible and custom scope. | D. P: viewport-only profiles disclose that scope; session and selected-range totals must reconcile. |
| [ ] F09.05 | POC/developing POC, value area, peaks/valleys and profile values without the histogram; swing-scoped profiles. | D/C. P: ties, expansion algorithm, node sensitivity and confirmed swing boundaries need explicit definitions. |
| [ ] F09.06 | TPO periods/letters or blocks, composite/multiple/custom, period splitting, session filters and initial balance. | D. P: time occupancy differs from traded volume; period length, alphabet overflow, value area and DST rules need separate tests. |
| [ ] F09.07 | Per-bar volume/side/delta/extrema/count/duration/rate, ratios and Close Of Trade values; COT percentage. | D Deep Stats, D/V v16 p. 12. P: COT here means Close Of Trade, not a CFTC report; define last-high/low timing, zero divisions and incomplete-side behavior. |
| [ ] F09.08 | Statistics/imbalance/auction overlays honor exchange-time filters and ETH/RTH reset. | D/V v16 p. 13. P: gap, partial session and correction state propagate into every derived total. |

### F10 - Tape, large executions and bubbles

Sources: [Volume Bubbles](https://www.deepcharts.com/helpcenter/deepdom/article/volume-bubbles), [Deep Trades](https://www.deepcharts.com/helpcenter/article/deep-trades-deepchart), [v16 hover support](https://www.deepcharts.com/changelog/v16), [chart catalog Big Trades/speed entries](https://www.deepcharts.com/helpcenter/indicators).

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F10.01 | Time-and-sales inspection with price, time, quantity, side and available execution metadata. | D Heatmap uses T&S; P separate inspectable tape, filters and pause/catch-up behavior. Retain provenance and unknowns. |
| [ ] F10.02 | Bubbles in volume, delta or bid/ask-split modes; execution-size and visual-size filters; selectable scaling. | D. P: scaling/viewport changes cannot alter totals or imply participant identity. |
| [ ] F10.03 | Manual versus adaptive large-trade thresholds, configurable marker colors/sizes/opacity and hover details. | D Deep Trades/v16. P: adaptive threshold formula and rolling reference window need validation; separate raw versus aggregated prints. |
| [ ] F10.04 | Distinguish grouped small executions, large individual executions, large passive interaction and large-aggressive/large-passive clash. | D current Deep Trades uses hollow/filled circles, square and diamond; requires MBO. P: require actual execution-to-order linkage, not timestamp coincidence. |
| [ ] F10.05 | Tape speed/instant speed, burst context and historical filtered execution inspection. | C/D. P: late/corrected prints update counts once; display gaps/drop policy under load. Clock and grouping conventions remain open. |

### F11 - Read-only ladders and independent profiles

Sources: [Advanced DOM](https://www.deepcharts.com/helpcenter/article/depth-of-market), [Heatmap source settings](https://www.deepcharts.com/helpcenter/deepdom/article/heatmap), PDF pp. 6-7. Account/order columns and click-to-trade behavior are excluded.

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F11.01 | Bid/ask price ladder with correct ticks, spread, resting quantities and available order counts. | D. P: MBP totals do not imply individual-order counts; partial depth has explicit venue/provider coverage. |
| [ ] F11.02 | Select MBP or MBO and filter minimum order size; market-maker exclusion only when supplied. | D. P: MBO order IDs do not identify real-world participants. Never infer maker identity or offer a functional filter without source evidence. |
| [ ] F11.03 | Configure/reorder/resize read-only columns including executed bid/ask, order counts, pull/stack and profile. | D. P: passive size, executions and removals remain different units/events. No interaction dispatches orders. |
| [ ] F11.04 | Multiple independent volume/delta/bid-ask profiles; daily versus user-reset scope and saved settings. | D/V. P: one profile reset does not reset its neighbours or delete recorded events. |
| [ ] F11.05 | Instrument context: prior-close/session-open change, traded volume/count and available price limits. | D. P: source/ref-time required; unavailable fundamentals withheld, not filled from unrelated instruments. |
| [ ] F11.06 | Recenter/follow, manual ladder inspection and book rebuild/gap/stale state. | D/P. Exact navigation policy open; snapshot/delta races, deletes and size-absent updates must pass independent level-sum examples. |

### F12 - Liquidity heatmap and book changes

Sources: [Heatmap](https://www.deepcharts.com/helpcenter/deepdom/article/heatmap), [Advanced DOM pull/stack](https://www.deepcharts.com/helpcenter/article/depth-of-market), [DeepDOM inventory](https://www.deepcharts.com/pricing/deepdom), [DeepDOM indicator catalog](https://www.deepcharts.com/helpcenter/deepdom/indicators).

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F12.01 | Historical time-price resting-liquidity bands with executed bubbles/price overlays. | D. P: MBP/MBO projections retain source coverage; a latest snapshot cannot recreate an absent historical interval. |
| [ ] F12.02 | Configurable intensity/palette, volume filters, depth limits and time/price resolution. | D/C, exact renderer settings audit open. P: legend identifies units, saturation, aggregation and whether filtering hides or removes data. |
| [ ] F12.03 | Add/remove quantity and pull/stack columns or series, with reset/decay conventions. | D. P: removal is unknown cause unless linked execution/cancellation evidence establishes otherwise. |
| [ ] F12.04 | Book speed, spread, depth profiles and market regime alongside the heatmap. | C/D. P: book-update speed differs from execution speed; sampling/smoothing and missing-update behavior must be explicit. |
| [ ] F12.05 | Seek/pan/zoom historical depth and compare several instruments/windows on a shared clock. | C replay, P shared-clock policy. Checkpoint reconstruction and tiles must match full replay across corrections, gaps and restarts. |

### F13 - MBO-derived studies and inference

Sources: [Iceberg](https://www.deepcharts.com/helpcenter/deepdom/article/deep-iceberg-(iceberg-detector)), [Reload](https://www.deepcharts.com/helpcenter/deepdom/article/deep-reload), [Liquidity Scan](https://www.deepcharts.com/helpcenter/deepdom/article/deep-liquidity-scan), [DeepDOM inventory](https://www.deepcharts.com/pricing/deepdom), [Deep Wall](https://www.deepcharts.com/helpcenter/article/deep-wall).

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F13.01 | Replenishment/iceberg markers with available size, execution and lifecycle evidence. | D/C. P: distinguish native evidence, synthetic replenishment hypothesis and unclassified reload; exact hidden total is not assumed known. |
| [ ] F13.02 | Stop-run/stop-activity markers and cumulative iceberg/stop series. | C catalog. P: explicit source stop flags or validated inference definition; visible sweeps alone do not certify stop origin. |
| [ ] F13.03 | Reload bands with automatic/manual thresholds, monitored levels, pull threshold and optional trend filter. | D. P: detector window and matching of remove/re-add remain model decisions; public controls do not specify an exact detector. |
| [ ] F13.04 | Liquidity scan bid/ask/difference with depth, weighting, last/peak reference, smoothing and order-age selection. | D. P: age/queue evidence is required for age filters; define baseline reset and gap treatment. |
| [ ] F13.05 | Absorption, passive-wall and liquidity-clustering/regime studies. | D/C. P: disclose statistical inference and instrument calibration; no claim of participant intent or guaranteed reaction. |
| [ ] F13.06 | Inspect model version, evidence, confidence/limitations and signal invalidation during replay. | P. Adversarial sequences and reference outputs are required before any exact-equivalence or detector-accuracy claim. |

### F14 - Options, profiles, exposure and classified flow

Sources: [desktop options inventory](https://www.deepcharts.com/helpcenter/deepgamma), [Web inventory](https://www.deepcharts.com/helpcenter/deepgamma-web/indicators), [GEX Profile](https://www.deepcharts.com/helpcenter/article/option-gex-profile), [Hedging](https://www.deepcharts.com/helpcenter/article/option-gex-profile-hedging-de), [Big Flows](https://www.deepcharts.com/helpcenter/article/option-big-flows), [Expected Move](https://www.deepcharts.com/helpcenter/article/option-expected-move), [Advanced Envelopes](https://www.deepcharts.com/helpcenter/article/option-envelopes-advanced-deepchart), and the distinct Web studies linked below.

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F14.01 | Chain/expiry/strike selection and call-put profiles using volume, gamma weighting or OI. | D/C. P: retain complete contract identity, multiplier, Greek units, OI effective date and missing-chain coverage; selectable sources remain distinct. |
| [ ] F14.02 | Classic and advanced option levels and Zero/Major/Minor Gamma envelopes; expiration and carry filters. | D. P: classic sign assumptions differ from classified/OI-derived positioning. Spot-repriced neutrality differs from cumulative-strike zero crossing. |
| [ ] F14.03 | Net/split GEX profiles and historical GEX heatmap; observed versus modelled inventory labels. | D. P: classify data/source assumptions explicitly; chain estimates cannot silently satisfy classified positioning. |
| [ ] F14.04 | Greeks/IV-based hedging profile with amplifying/attenuating/neutral representation. | D. P: repricing model, sign convention and exposure-to-hedge conversion remain open; dealer actions are estimates, not observed futures executions. |
| [ ] F14.05 | Expected-move band, daily/30-minute horizons and chosen deviation/IV method. | D. P: settle session horizon/year basis, IV selection and calibration; display coverage assumptions, not guaranteed probability. |
| [ ] F14.06 | Large option flows filtered by premium/expiry, with call-put, buy-sell and open-close distinctions where delivered. | D. P: premium uses contract multiplier/currency; classified fields require licensed evidence, not price-at-bid/ask guesses. |
| [ ] F14.07 | Option Delta, Call/Put Volume, Summary and Summary GEX lower panes. | C/D desktop catalog. P: actual contracts, premium, delta exposure and gamma exposure use distinct units, normalization and session reset. |
| [ ] F14.08 | [Net Flow](https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-net-flow): call, put and difference accumulation. | D Web. P: exact source/classification/units and correction replay require agreement. |
| [ ] F14.09 | [Market Maker Pressure](https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-market-maker-pressure-deepgamma-web), optional two averages and overlay/lower-pane placement. | D Web observable controls; pressure calculation unresolved. P: no ordinary-chain substitute for participant-labelled inputs. |
| [ ] F14.10 | [Market Maker Sentiment](https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-market-maker-sentiment): regime, direction and volatility strips/background. | D Web; source describes SPX/CBOE scope. P: exact regimes and cross-market adaptation unresolved, not universalized from that label. |
| [ ] F14.11 | [Dynamic Walls](https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-dynamic-walls): main/overlap bands and above/inside/below context. | D Web observable display; proprietary formula unresolved. P: retain study in full target inventory with explicit unavailable status until validated. |
| [ ] F14.12 | [Exhaustion Detector](https://www.deepcharts.com/helpcenter/deepgamma-web/article/option-exhaustion-detector): side/action markers, pressure sensitivity and price filter. | D Web controls; detector formula unresolved. P: no claim of guaranteed reversal or option-position identity from inferred trades. |
| [ ] F14.13 | As-of options history and paired underlying/related-market views. | D/C v16 advertises one-minute SPX updates/nine-month history; P broader capability-driven coverage. Licensed historical delivery, timing and mapping accuracy are separate gates. |

Web-specific studies are retained to prevent an accidental inventory omission. Their inclusion is proposed research coverage; desktop/Web packaging does not establish our entitlement. Futures options, additional equity/index options and future asset extensions remain in the destination; exercise, settlement, expiry precision, pricing models and available classifications must be verified individually rather than inheriting SPX semantics.

### F15 - Replay, patterns and analytical backtesting

Sources: [Pattern Builder](https://www.deepcharts.com/helpcenter/article/deep-pattern-builder), [tick replay inventory](https://www.deepcharts.com/helpcenter/deepdom/features), [DeepDOM replay/backtester](https://www.deepcharts.com/features/deepdom), [v16 options history](https://www.deepcharts.com/changelog/v16).

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F15.01 | Select historical dates/ranges, start/pause/step/speed/seek and reconstruct studies/book/flow. | D/C. P: one availability-aware event clock, exact contract, explicit missing ranges and per-stream tie ordering. |
| [ ] F15.02 | Synchronized multi-symbol/multi-panel replay with optional unlinked inspection. | P. Equal seeks match full replay; cached future data cannot leak through a study or tooltip. |
| [ ] F15.03 | Pattern editor using candle, study and constant inputs, arithmetic/comparisons and AND/OR composition. | D. P: versioned safe expression tree, warm-up, zero-division, unavailable inputs, bar offset and confirmation rules. |
| [ ] F15.04 | Pattern markers/alerts, reusable rules and historical signal statistics. | D/P. Decide trigger timing, overlapping signals and held-out validation; identify hindsight/repainting explicitly. |
| [ ] F15.05 | Analytical simulated-result report, parameter comparison and journal handoff. | C/D backtester, P report contract. Hypothetical fills, fees, slippage, latency and partial fills need explicit assumptions; broker execution excluded. |
| [ ] F15.06 | Durable partitions/indexes/checkpoints, cancellation and restart without unbounded full-history loading. | P. Data retention, seek cost and bounded memory must pass P02 workload acceptance; no automatic deletion proposed. |

### F16 - User-authorized journal and observational risk

Sources: [DeepDOM Backtester & Journal inventory](https://www.deepcharts.com/pricing/deepdom), [desktop product inventory](https://www.deepcharts.com/pricing/deepchart). Detailed journal schema/workflow is C-level evidence, not inferred from its name.

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F16.01 | Explicit user file import, preview, matching and repeat-import deduplication. | C journal target; P safe local import. Exact formats and authorized files remain undecided; no account connector assumed. |
| [ ] F16.02 | Trade review with tags, notes, screenshots and linked market/replay context. | C/P. Define timezone, symbol/contract matching, partial fills and immutable original provenance. |
| [ ] F16.03 | Realized/unrealized results, commissions, FX, drawdown, exposure and performance summaries. | C risk/journal target; P calculation contracts. Independent worked examples, missing fee/FX treatment and chosen matching convention required. |
| [ ] F16.04 | Hypothetical risk/reward scenarios and analytical backtest imports. | P non-trading extension. User-input scenarios differ from actual positions; no order limits, liquidation, copying or account mutation. |
| [ ] F16.05 | Local review/export and explicit retention/privacy controls. | P. Data-source permission and archive policy require a separate decision; no automatic upload or deletion. |

### F17 - Instrument identity, discovery and extension

Sources: [DeepDOM market mapping help](https://www.deepcharts.com/helpcenter/deepdom/how-to), [v16 instrument dialog and single-stock futures](https://www.deepcharts.com/changelog/v16); accepted multi-asset PROJECT scope. Most registry details are P contracts.

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F17.01 | Search/browse exact venue/instrument/expiry and map raw provider aliases. | D/C. P: ambiguous ticker is not silently resolved; show asset, venue and contract before selecting. |
| [ ] F17.02 | Registry carries currency, tick table, quantity unit, lot size, multiplier and derivative relationships. | P. Exercise ordinary/fractional prices, changing tick tiers, share versus contract volume and multiplier examples. |
| [ ] F17.03 | Capability matrix for trades, side evidence, quotes, MBP/MBO, sequence, history, Greeks/OI and classifications. | D source-dependent features; P explicit registry. Feature controls explain missing capability without claiming entire-market parity. |
| [ ] F17.04 | Add asset adapters/panels/studies without a fixed ES/NQ or four-symbol host allowlist. | P accepted destination. New asset metadata/capabilities drive reuse; tool installation still needs no static host registry rebuild. |
| [ ] F17.05 | Compare/overlay instruments with explicit price, percentage or mapped scales and coordinated discovery. | C Overlay Symbol/catalog. P: FX/projection mapping must expose source/as-of and units. Scanner/correlation UI visible in PDF is retained as a research gap, not claimed documented behavior. |

### F18 - Session, calendar, contract and adjustment policy

Sources: [Price Settings](https://www.deepcharts.com/helpcenter/article/price-settings), [rollover help inventory](https://www.deepcharts.com/helpcenter/deepdom/how-to), [v16 session filters](https://www.deepcharts.com/changelog/v16).

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F18.01 | Exchange-time calendars, trading dates, RTH/ETH/custom filters and reset boundaries. | D. P: authoritative venue schedules including DST/overnight/holiday/early-close; display timezone is separate. |
| [ ] F18.02 | Auction inclusion/exclusion and halt/price-limit context. | D settings/DOM. P: recognize actual flags; missing intervals are not automatically exchange closures. |
| [ ] F18.03 | Actual-contract rollover versus continuous series; date/volume trigger and adjusted/unadjusted variants. | D. P: transformation and roll decision recorded; continuous price history must never substitute for actual-contract depth. |
| [ ] F18.04 | Equity corporate actions, historical adjustment and symbol changes. | P necessary multi-asset extension. Decide split/dividend/merger treatment without rewriting original observations. |
| [ ] F18.05 | Options exercise style, expiry time, settlement and contract multiplier changes. | P necessary multi-asset extension. Date-only expiry cannot silently imply midnight or uniform European/index semantics. |

### F19 - Workspace, templates, theme and reusable tools

Sources: [Chart Window](https://www.deepcharts.com/helpcenter/article/chart-window), [DeepDOM configuration inventory](https://www.deepcharts.com/helpcenter/deepdom/how-to), [v16](https://www.deepcharts.com/changelog/v16), directly observed PDF pp. 3-8; existing reviewed Dockview implementation remains the baseline.

| Check | Proposed observable behavior | Evidence / decision and acceptance gate |
|---|---|---|
| [ ] F19.01 | Tabs, split/dock, independent pop-outs/return and saved arrangement with stable panel identities. | D/V plus existing baseline. P: retain accepted main-owner/child-close rule; larger capacities require workload evidence. |
| [ ] F19.02 | Optional right-side independent profile columns and lower study panes within a chart panel. | V PDF pp. 2-3/7; D chart-area/profile settings. P: panel internals remain configurable inside free workspace docking. |
| [ ] F19.03 | Indicator configuration, chart template, drawing style and whole workspace are separately versioned objects. | D/V. P: explicit replace/merge semantics, missing-capability placeholders and non-destructive migration. |
| [ ] F19.04 | Seven option preset shortcuts with click-to-load and context settings; customizable non-trading shortcuts. | D/V v16 pp. 3-4. P: decide additive/toggle/replace behavior and avoid silently resetting studies or drawings. |
| [ ] F19.05 | Semantic app themes across chart, profile, DOM, indicators and destination windows. | D/V PDF pp. 7-8. P: theme changes preserve semantic positive/negative/unknown distinction and accessibility. |
| [ ] F19.06 | Local screenshot/export actions and annotations with chosen save/copy behavior. | D Chart Window. P: browser-specific clipboard/download behavior needs acceptance; no automatic sharing. |
| [ ] F19.07 | Independent runtime tools with selected data context, saved settings, subscriptions and failure recovery. | P extension of reviewed primary-context tool contract. Linking groups/selected-chart contexts remain proposed; focus must not silently retarget data. |
| [ ] F19.08 | Keyboard, focus, compact sizing, monitor/DPI recovery, hidden-panel resource policy and multiwindow endurance. | P production acceptance. Current three-chart/twelve-tool limits remain until separately authorized capacity proof. |

<a id="proprietary-study-register"></a>
### Proprietary targets and proposed equivalents - retained and blocked

**Accepted policy, proposed calculations, no implementation approval.** All rows are presently **BLOCKED for completion**: the new scope has not been implemented and its data/calculation/independent-validation package is incomplete. Some rows have a candidate calculation; others explicitly have none. An unspecified calculation is a blocker, not an invitation to invent the vendor's algorithm. No named target is removed when blocked.

Each eventual proposed equivalent must carry the display/documentation label **TradeDesk implementation - independently validated; Deepcharts equivalence unresolved**, plus its own neutral name, version and evidence record. Before validation the label must say **proposed/unvalidated**, not independently validated. Vendor names below are comparison inventory references. Exact Deepcharts equivalence is not claimed by any candidate. Shared primitives do not combine acceptance of separately named studies or desktop/Web variants.

Required study record: purpose and observable outputs; instrument/venue applicability; exact inputs, units, provenance and rights; complete calculation including windows, initialization, thresholds, resets, confirmation, missing/gap/correction handling; independent expected values and dataset-level validation; known differences and uncertainty; version and status. Mark blocked if any necessary input, specification or validation is insufficient. Mathematical correctness does not by itself validate a predictive detector. Detector validation needs held-out observations, a defined ground truth/proxy and false-positive/false-negative or calibration criteria agreed before testing. No accuracy numbers are promised now.

In the following register **candidate** always means our proposed mathematics, not a source-derived vendor formula. All lookbacks, thresholds, calibration, minimum sample sizes and predictive tolerances not explicitly defined remain TBD and blocking. The source articles beside F08-F15 establish purposes/controls; [R11 provenance](DASHBOARD_RESEARCH.md#r11-behavior-audit) distinguishes detailed evidence from catalog-only targets.

| Retained target / purpose | Required inputs | Proposed calculation / specification gap | Independent validation criteria | Known differences / blocking evidence |
|---|---|---|---|---|
| E01 Deep Delta (chart and DOM): filtered directional execution volume. | Trades with quantity, supported aggressor evidence, session and size ranges. | Candidate: sum buy quantity minus sell quantity in each enabled interval; retain unknown volume separately. Each range is independently filtered; overlapping ranges are not additive partitions. | Hand totals, range edges/overlap, unknown-side conservation, resets, corrections and replay equality. | Vendor grouping/side rules not established. Actual bridge aggressor evidence missing; new acceptance blocked. |
| E02 Deep Print (Footprint): executions at price, imbalance and bar statistics. | Tick executions, side/unknown, stable price bins, ordered bar membership. | Candidate: per-bin buy/sell/unknown sums and explicit diagonal or same-price ratios. Zero denominator, threshold and stacked-run rules TBD. | Independent bins/ratios, conserved volume, tick grouping, forming/final/corrected bars, viewport invariance. | OHLCV approximation cannot qualify. Vendor defaults and all imbalance variants still need definition. |
| E03 Deep Profile: time/price volume and delta distributions. | Executions, price ladder, selection/session boundaries. | Candidate: sum chosen volume/side quantity by bin; select POC with deterministic ties; value-area expansion/percentage TBD. | Hand histograms, POC ties, total conservation, selection endpoints, reset and correction cases. | Existing approximate profile differs; session/composite/visible/custom variants each need acceptance. |
| E04 Deep Profile Swing: profiles for price swings. | E03 inputs plus causal swing anchors and confirmation times. | Candidate: E03 over each confirmed swing. Swing/revision rules not yet specified. | Known swing sequences, delayed confirmation, unchanged past output unless explicitly revised, profile totals. | Vendor swing algorithm unknown; hindsight-filled swings cannot masquerade as real-time signals. |
| E05 Deep Profile Values: inspect profile-derived levels without the histogram. | Validated profile result and exact level definitions. | Candidate: expose E03 POC/value-area/node values as independently selectable series. Node algorithm TBD. | Values equal independently expected profile values across layout/history changes. | Shares E03 blockers; vendor node/tie rules unresolved. |
| E06 Deep Stats: per-bar volume/trades/delta extrema and Close Of Trade statistics. | Ordered tick trades, side evidence and intra-bar extrema sequence. | Candidate: totals and running-delta extrema; COT and COT percentage exact formulas/denominator not yet specified. | Hand event-order cases including repeated extrema and zero totals; corrections and forming-bar behavior. | COT means Close Of Trade here, not CFTC Commitments of Traders. PDF establishes the percentage control, not its formula. |
| E07 Deep Trades (Deepchart): large/aggressive/passive execution classifications. | MBO plus linked executions/aggressive and passive order identities, venue semantics. | Candidate: deterministic order-linked execution grouping; distinguish small grouped, large individual, large passive, and large aggressive versus large passive categories. Threshold/grouping window TBD. | Labelled order lifecycles, split fills, simultaneous orders, cancels/resets/gaps, classified versus unknown totals. | Plain tape/Big Trades cannot qualify; vendor linking/grouping unavailable, bridge linkage incomplete. |
| E08 Deep V-Tracker: rate/pressure/absorption/exhaustion context. | Trades, supported sides, depth where required and calibration samples. | Calculation not specified. Specify each acceleration, exhaustion and level module independently; causal rate/normalization candidates require review. | Hand module cases plus held-out detector labels, signal timing, invalidation, gaps and cross-regime stability. | Proprietary algorithm unavailable; matching colors/module names is insufficient. Model and validation blocked. |
| E09 Deep-M Effort (NQ): effort/directional zones and average. | Tick/side evidence, range construction, price response and instrument calibration. | Calculation not specified; effort normalization, zones and averaging require an explicit model. | NQ/40 Range reference workflow, independent values once specified, held-out calibration and other-market applicability tests. | Vendor's NQ specialization retained as a reference; our broader scope does not establish transferability. |
| E10 Deep Wall: passive-wall/absorption context. | Depth/order lifecycle and linked executions where required. | Calculation not specified; wall persistence, absorbed-volume and rejection criteria TBD. | Annotated held-out sequences, persistence/gap failures, timing and false alarms. | Vendor describes ES use; inferred rejection is not participant intent or guaranteed support. |
| E11 Deep-M IVB: opening-range projection/context. | Authoritative session, selected 15/30/60-minute opening range, historical calibration. | Candidate: causal range high/low plus explicitly calibrated extension bands; multipliers/model/protection rules TBD. | Independent range values, holiday/DST/missing-open cases, no pre-close lookahead and held-out projection calibration. | Proprietary statistical bands not known; projected targets remain analytical, no orders. |
| E12 Deep Pattern Builder: composable analytical conditions. | Typed price/study inputs with availability times. | Candidate: versioned typed expression tree for arithmetic/comparison/AND/OR and nested groups; missing/warm-up semantics TBD. | Truth tables, type errors, cycles, missing data, timestamp causality, independent condition sequences. | Vendor grammar/limits not fully audited; an explicit rule evaluator is our implementation. |
| E13 Auto-Backtester: evaluate patterns historically. | E12, durable history; explicit entry/exit, fee/slippage/fill conventions for hypothetical results. | Candidate: deterministic event replay with proposed fills separated from observed trades; exact fill model TBD. | Independent worked ledger, no lookahead, competing same-time events, costs, replay equality and sensitivity cases. | Vendor fill/statistics model unknown; no simulated result is live execution evidence. |
| E14 Deep Iceberg (Iceberg Detector): hidden/replenished liquidity evidence. | MBO/venue refresh flags if supplied, linked executions, images/resets and labels. | Native flags can be reported as source facts; inferred replenishment rule not specified. Keep native/inferred/unknown separate. | Known refresh sequences and adversarial cancels/readds, gap invalidation; held-out labelled detection. | Hidden total/order identity cannot be manufactured from MBP. Inference validation and usable data blocked. |
| E15 Deep Reload: liquidity removal/reappearance bands. | Depth lifecycle, price, thresholds/windows, optional trend input. | Calculation not specified; removal/reappearance matching, age, bands and auto threshold model TBD. | Independent lifecycle cases and held-out annotations; reset/replay, same-size unrelated orders and missing messages. | Observable controls documented; detector formula unpublished. |
| E16 Deep Liquidity Scan: bid/ask liquidity balance. | Depth, level distances, supported order ages and valid book state. | Candidate: weighted bid and ask sums and difference, optional smoothing; weights, peak reference/reset and age filter TBD. | Hand weighted ladders, truncated book and unknown ages, smoothing initialization, gaps/resets. | Public controls do not specify weighting/calibration; unknown age cannot satisfy age filtering. |
| E17 Absorption (DeepDOM): traded quantity against limited price progress. | Side-labelled executions, tick distance, optional depth and labelled examples. | Calculation not specified; price-progress window, volume normalization and confirmation criteria TBD. | Hand boundary sequences and held-out labelled absorption, regime sensitivity and gap behavior. | Inference, not known participant intent; vendor method unknown. |
| E18 Stop Run / Stop Spotter: stop-associated bursts. | Explicit source stop flags or an agreed labelled proxy; ordered trade/depth stream. | Calculation not specified; sweeps may be a separately named proxy, never a confirmed-stop classification. | Labelled stops versus unrelated sweeps, false alarms/misses, timestamps and gaps. | Stop origin often unobservable. Data/ground truth blocked; both names retained separately. |
| E19 Cumulative Iceberg/Stop: accumulation of classified detector quantities. | Validated E14/E18 detections, unique IDs, quantity meaning and reset scope. | Candidate: sum deduplicated validated quantities by class; revisions retract prior contributions. | Independent cumulative ledger, duplicates/retractions, session resets and seek equality. | Blocked by underlying detectors; inferred quantities cannot become observed facts through aggregation. |
| E20 Liquidity Tracker / Regime: liquidity dynamics and regime context. | Depth/prints/history and source-specific capabilities. | Calculation and mapping between marketing labels and installed studies not specified. | Explicit regimes, independent state-transition cases and held-out calibration once specified. | Marketing evidence alone; retain labels rather than asserting they duplicate Deep Reload/Scan. |
| E21 Option Profile: call/put activity by strike. | Complete chains/trades or OI snapshot, Greeks where weighted, as-of and contract metadata. | Candidate: aggregate selected quantity by strike/call-put; gamma-weighted activity remains distinct from positioned GEX. Source and weighting convention TBD. | Hand strike sums, multipliers/units, partial chain, expiry and timing cases. | Activity is not dealer inventory. Desktop/Web inputs/defaults may differ. |
| E22 Option Levels: activity-based strike levels. | E21 with chosen volume/OI/gamma weighting. | Candidate: ranked extrema with explicit tie/expiry/filter policy; selected level rules TBD. | Worked strike rankings, ties, missing contracts and as-of corrections. | A largest-volume level is not necessarily a vendor wall or participant position. |
| E23 Option Levels Advanced: classified positioning levels. | Licensed participant-position/open-close data, contract metadata and as-of/carry history. | Calculation not specified; classification-to-position reconstruction, carry and ranking TBD. | Reconcile classified input and inventory evolution independently, including revisions/expiry and incomplete classes. | Ordinary chains cannot satisfy advanced inputs. Classified source/reference blocked. |
| E24 Option Envelopes: gamma regime/major-minor levels. | Complete chains, Greeks or agreed repricer, underlying, rate/dividend/IV model, sign convention. | Candidate: find spot-repriced aggregate-gamma root and declared concentration levels; bracket/no-root/multiple-root rules TBD. | Independent spot-repricing examples, sign/unit tests and explicit no-root cases. | Cumulative-strike crossing is different; classic dealer sign assumptions remain modelled. |
| E25 Option Envelopes Advanced: classified gamma levels. | E23 positioning plus E24 repricer and as-of history. | Candidate: same explicitly specified level calculation on validated classified positions; carry/model details TBD. | Independent classified exposure ledger and spot-root/levels, expiry/correction/replay cases. | Source positions and complete validation absent; does not pass on classic assumptions. |
| E26 Option Expected Move: IV-based range. | Underlying, selected IV, horizon, calendar/year basis and model applicability. | Candidate: S times IV times square root of T for a declared diffusion approximation; daily/30-minute horizons and IV selection TBD. Alternatives need explicit pricing model. | Hand units/time cases, holidays/overnight horizons and empirical held-out interval calibration. | Symmetric approximation is not proven vendor mathematics or guaranteed sigma coverage; futures options may need another model. |
| E27 Option GEX Profile: signed exposure by strike. | Positions or explicitly modelled OI signs, gamma, multiplier, underlying and chosen units. | Candidate for per-1%-spot dollar gamma: signed contracts times multiplier times gamma times S squared times 0.01, where gamma is per underlying price unit. Convert other units explicitly. | Hand sign/multiplier/currency cases, independent repricing derivative checks and strike totals. | This candidate convention is ours. OI-sign assumptions are not observed dealer positions; proxy baseline insufficient. |
| E28 Option GEX Heatmap: historical strike/exposure tiles. | Validated E27 or classified exposure snapshots, availability time and history. | Candidate: time/strike projection of valid exposures with declared carry/interpolation; no future snapshots in past cells. | Independent cell values, gaps/as-of boundaries, seek equality and signed scale legends. | Web/desktop claim classified exposure; classic proxy history cannot qualify for that branch. |
| E29 Option GEX Profile Hedging: estimated change in underlying hedge demand. | Validated positions, repricer/Greeks/IV scenarios and underlying conversion units. | Candidate: negative change in modelled position delta across explicit price/time/IV scenarios; conversion to related futures TBD. | Finite-difference delta cases, unit/sign conservation, neutral/amplifying/attenuating cases. | Not observed hedging orders. Vendor scenario/Greek weights unknown; model/reference blocked. |
| E30 Option Big Flows: large option premium events. | Trades/quotes, multiplier/currency; licensed buy-sell/open-close/participant labels where claimed. | Candidate: price times contracts times multiplier; threshold and grouped execution rule TBD. Use source labels only; inferred side separately named. | Hand premium/grouping cases, unknown labels, corrected/complex trades and labelled reference reconciliation. | Premium size does not prove institution identity. Missing classifications keep their behavior branch blocked. |
| E31 Option Delta: directional option-flow exposure. | Option trades, Greek delta, multiplier and supported side/classification. | Candidate: signed executed contracts times multiplier times delta; disclose side/sign and Greek timestamp. Exact weighting/reset TBD. | Hand calls/puts/buy-sell cases, unknown side, Greek timing, corrections and cumulative reset. | Flow delta differs from dealer inventory and cannot imply actual hedge transactions. |
| E32 Option Volume: call/put activity bars. | Options executions, contract kind, units and session. | Candidate: sum call and put contracts in each bar; unknown/complex legs explicit; optional premium separately named. | Hand counts, multi-leg/duplicate/correction cases and conservation. | Desktop catalog item retained separately; not collapsed into option delta or premium. |
| E33 Option Summary: classic aggregate gamma oscillator/regime. | Validated classic E27, sign convention and expiry selection. | Candidate: sum selected signed exposures; regime sign and near-zero tolerance TBD. | Independent strike-sum/sign cases, missing chains and as-of reset. | Source models/defaults unknown; a classic assumption is not classified exposure. |
| E34 Option Summary GEX: classified aggregate gamma oscillator/regime. | Validated classified exposure/position model and history. | Candidate: sum validated classified exposures with declared units; thresholds/carry TBD. | Classified reconciliation, independent totals, near-zero and missing-class cases. | Distinct from E33. Licensed classified source and validation blocked. |
| E35 Option Net Flow (Web): call/put session accumulation. | Licensed classified option flow, quantity/exposure definition and session. | Candidate: separate call and put cumulative totals and their difference; units/side/open-close convention TBD. | Worked cumulative ledger, class corrections, carry/reset and seek equality. | Vendor units/weighting require audit; ordinary chains are not the classified flow input. |
| E36 Option Market Maker Pressure (Web): flow-derived pressure and averages. | Licensed market-maker-labelled flow, timestamps and history. | Calculation not specified; pressure definition and the two moving-average rules TBD. | Independent numeric cases after specification, class reconciliation, timing and gap tests. | Cumulative price-inferred trade side must not be relabelled market-maker pressure. |
| E37 Option Market Maker Sentiment (Web): regime/direction/volatility context. | Classified SPX/CBOE evidence and any defined model inputs/history. | Calculation not specified; regime boundaries, direction and volatility transforms TBD. | Defined transition tables, independent values and held-out regime/calibration observations. | Vendor's SPX applicability is verified, cross-market transfer is unproven. Data/model blocked. |
| E38 Option Dynamic Walls (Web): context bands/overlap. | Vendor describes SPX/CBOE; our model inputs require explicit agreement. | Calculation not specified; band construction, overlap and confirmation TBD. | Hand band/overlap cases after specification, causal replay and held-out behavior validation. | Proprietary formula unavailable; generic bands cannot pass merely by looking similar. |
| E39 Option Exhaustion Detector (Web): classified side/action exhaustion markers. | Licensed classified flow, pressure model, price filter and labels. | Calculation not specified; side/action assignment, pressure threshold, price filter and confirmation TBD. | Hand predicates after specification plus held-out exhaustion labels/calibration and false-alarm criteria. | Unclassified flow cannot support participant-labelled markers; model/data/validation blocked. |

The conventional/auction register above also retains vendor-specific studies whose proprietary status is not established: ADR Target, Absolute Levels, Auction Gap Tracker, Confluence Identifier, Divergence Detector, FVG Identifier, Gap Detector, Important Levels, Imbalance Rejector, Imbalance Tracker, Price Movement Levels, Ratio Highlight, Session Imbalance, Shift Candle, Swing Point, Volume Swing, Volume/Delta Sprint and others. **No equivalent calculation is yet proposed for catalog-only targets**. Each remains blocked for detailed source/specification/validation rather than omitted or presumed conventional. A detailed record with all required fields must precede proposing its equivalent.

DOM catalog closeout retains these exact inventory names independently, mapped to their family: Absorption (E17); Big Trades (F10); Book Speed (F12); Cumulative Iceberg/Stop (E19); Cumulative Volume Delta and Delta Bar (F08); Important Levels (F18); POC Dynamic and Volume Profile (F09); Session Imbalance (F08); Spread Bid/Ask (F11); Stop Run (E18); Volume (F09); Volume Swing (F08/E04 applicability TBD); VWAP + Envelopes (F08). Chart Deep studies E01-E12 and DOM Deep studies E01/E14-E16 have separate settings/placement acceptance even when sharing arithmetic. DeepGamma's fourteen desktop and nineteen Web catalog variants remain separate acceptance targets: shared E21-E39 rows do not certify identical input, controls or portability. These catalogs plus Pro-specific packaging remain a baseline, not a verified complete installed-product inventory.

<a id="multiasset-proof-contracts"></a>
### P01-P03 acceptance contracts to settle before implementation

Proofs are a sampling strategy for the full destination, not permission to drop other families. Synthetic correctness, rendered acceptance, recorded-data acceptance and any future provider acceptance remain separately labelled.

| Proof | Independent pass/fail content | Inputs and workload to agree |
|---|---|---|
| P01 footprint/aggregation | Hand-calculated bins, buy/sell/unknown conservation, size filters, grouping, imbalance denominators, corrections and threshold crossings. Replay from beginning equals checkpoint/seek and future live projection. Browser zoom/window changes retain totals and show quality. | Representative equity with auctions/odd-lot semantics; actual futures from at least two venue families when licensed samples exist; a variable-price/unit case. Rates/burst length, trade-count/volume/range variants, bins, simultaneous views, duration, render latency p50/p95/p99, memory/CPU ceilings TBD. No proof can certify aggressor accuracy without reference labels. |
| P02 depth/history/rendering | Known image/delta interleavings, partial size changes, deletes, duplicated IDs and reset/gap cases. Compare independently calculated levels, book state and time-price tiles. Seek hash equals full replay; unsupported removal cause remains unknown. Test two candidate renderers on identical data only if an alternative is justified. | MBP and MBO at agreed depths, executed-order linkage where supplied, cross-symbol tie order, depth bursts, retained duration, tile resolution, views/popouts, target frame rate, seek/rebuild time, bounded-memory and stall recovery budgets TBD. Dropped durable input fails; deliberate UI coalescing is measured separately. |
| P03 options/history/classification | Hand-worked Greek/multiplier/currency/sign cases, complete/partial chain flags, expiry/as-of boundaries, spot repricing versus strike accumulation, classic versus classified exposure, carry/reset/correction and missing-input cases. Reconcile licensed participant/open-close labels against an independent reference. | ETF/index examples plus an individual-equity option and futures-option metadata/model case; classified SPX branch only when rights/reference exist. Contract/strike/expiry counts, refresh and history duration, underlying mapping, windows, latency/freshness/seek budgets TBD. Unavailable classified data remains an unresolved branch rather than passing on ordinary chains. |

For each proof record: exact dataset/hash/provenance, capability/rights, correctness tolerance, rate distribution and bursts, hardware/browser/monitor workload, repeated-run method, p50/p95/p99 timing, maximum memory, CPU/frame time, observed loss/coalescing, failure recovery and pass/fail. Numerical targets must follow an agreed workload and measured baseline; no arbitrary throughput promise or synthetic-as-live claim.

<a id="multiasset-open-decisions"></a>
### Remaining decisions, in dependency order

Recommendations below are proposals, not adopted choices. Decide them in manageable rounds; planning approval does not authorize proof code or a feed.

| Decision | Recommended starting position | Still required from the user / evidence |
|---|---|---|
| D01 coverage/equivalence - ACCEPTED | Retain every proprietary study; independently validated equivalents are acceptable under the [accepted policy](../DECISIONS.md#proprietary-equivalents). Label each as our implementation, document purpose/inputs/calculation/validation/differences, mark insufficient data or validation blocked. | Acceptance policy settled by the user. Per-study model, inputs and validation remain required; exact Deepcharts equivalence unresolved. No implementation authorized. |
| D02 initial acceptance markets | Generic registry from the start; representative US equity/ETF/index-option, actual futures across different venue families and equity/futures-option metadata cases. | Select initial exchanges/products and priority; this is test ordering, not the permanent market universe. |
| D03 data/history/rights | Inventory trade-side, MBP/MBO, execution-order linkage, classified options, historical delivery and retention rights separately. | Set research/purchase budget and approved provider evaluation scope. RAPI response/conformance and provider restart remain separate gates. No purchase or connection now. |
| D04 semantics/models | Exact decimal/tick/unit contracts, availability-aware events, retained unknowns, explicit formula/version and corrections. | Decide volume-bar splitting, Renko/range rules, profile value area, aggressor classification, OI/exposure signs, pricing/IV and continuous-series policies with examples. |
| D05 workspace interactions | Preserve Dockview/free placement; offer the PDF's profile columns/lower panes as optional chart composition. Separate chart presets from full workspaces; local alerts first. | Preset toggle/merge/replace behavior, context linking, drawing scope, theme controls, shortcut inventory and external-alert expectations. Banner-obscured gestures need reference evidence or explicit design choices. |
| D06 proofs/workload | Specify P01/P02/P03 correctness together; prioritize identity/calendar/events and P01, then P02; investigate P03 rights in planning concurrently. | Choose proof priority and actual working workload: symbols, depth, history, charts/windows, monitors, duration and responsiveness expectations. Offline proof approval grants no provider acceptance. |
| D07 history/retention | Preserve originals; use indexed partitions/checkpoints and measured storage needs. | Agree retained horizons by stream, disk budget, correction horizon, export/portability and backup. No automatic retention deletion. |
| D08 venue/calendars | Separate exchange truth from display time, continuous history from actual-contract depth and equity adjustments from raw data. | Pick authoritative metadata/calendar sources and adjustment/roll defaults. Vendor help examples are not exchange authorities. |
| D09 journal/risk | User-authorized local files first; analytical risk and hypothetical scenarios only. | Import formats, matching/PnL/fees/FX, sensitive-data permission and retention. Account-derived connectors need separate authorization. |
| D10 completeness closeout | Maintain a source-versioned mapping from each catalog item to behavior IDs, excluded trading behavior or an explicit unresolved gap. | Remaining individual conventional-study pages, exact proprietary models, scanner/correlation viewer, journal workflow and Web-versus-desktop differences need further reference audit. Do not declare 100% parity from this first pass. |

<a id="engineering-defaults"></a>
## Engineering recommendations - proposed defaults for review, October7

**STATUS: PARTIAL.** This is the recommended continuation of the existing 95 behavior checks, 39 study records and P01-P03, not a second feature specification or implementation approval. Those IDs retain ownership; the conventions below supply starting choices, dependencies and acceptance gates. [Research evidence](DASHBOARD_RESEARCH.md#r11-engineering-evidence) owns package distinctions, current public source/cost checks and uncertainties. Earlier D02-D10 questions are replaced for this review by concrete recommendations here, not silently adopted decisions.

| Decision class | Current disposition |
|---|---|
| APPROVED | Full multi-asset non-trading destination; ES/NQ are examples; independently validated clearly labelled equivalents; preserve work; existing bounded Dockview/free panels/multiple children/main-close/restore-docked policies. Existing approval does not cover expanded capacity or new slices. |
| PROPOSED | All new defaults, model conventions, representative acceptance markets, history/workload budgets and implementation sequence in this section. Review can adopt defaults, but code/proofs/provider activity still need separate scoped approval. |
| BLOCKED | Required data/rights/starting inventory/ground truth or model validation missing; current RAPI conformance; exact proprietary equivalence; approved journal input absent. A blocked target stays in inventory and cannot be counted complete. |

### Representative acceptance markets - D02/D08

Recommend the following set. Product root names describe test cases, not application allowlists; choose exact listed contracts/series through versioned metadata at test time. No current entitlement or data acquisition is assumed. Price increments/multipliers/sessions are discovered per instrument and effective date; test assertions are independent of that registry's implementation.

| Representative | What it exercises | Acceptance dependency / deliberate difference |
|---|---|---|
| AAPL equity | Individual-stock prints, venue versus consolidated views, halts/auction state, corporate-action adjustment and symbol lookup. | Licensed reference tape/conditions and corporate-action metadata. A synthetic split fixture proves mathematics only. Tick policy is metadata, not a universal one-cent assumption. |
| SPY equity/ETF | ETF identity, extended versus regular-session views, related SPX/ES context without treating them as the same asset. | Trades/quotes/reference calendar. Projected overlays require a declared mapping; exact price links are refused across different instruments. |
| ES and NQ futures | Quarter-point examples with different point values; high activity, quarterly rolls, distinct primary/comparison contexts and contract-preserving depth. | Retain owned bounded examples; validate current metadata before a broader run. NQ's $20/point example is sourced; existing acceptance does not validate every sequence/side or full session. |
| CL futures, NYMEX | Decimal price/unit conversion, 1000-barrel contract example, monthly expiration and physical-delivery metadata. | Current termination/calendar rules and licensed data. Zero/negative-price synthetic cases test architecture; no positive-price invariant may apply to all markets. |
| 6E futures, CME | Small decimal increments, USD-per-EUR versus contract quantity, distinct outright/spread tick rules and FX settlement. | Current per-instrument/specification metadata, not rounding everything to two decimals. Outright source example125000EUR/0.00005 is not reused for spreads. |
| ZN futures, CBOT | Fractional quotation/display, point/multiplier distinction, delivery/expiry/calendar semantics differing from equity futures. | Current complete ZN metadata/rulebook verification remains pending; do not copy another Treasury contract's rules. Fractional fixtures can proceed offline after slice approval, not real-session acceptance. |
| FGBL futures, Eurex | Second exchange infrastructure, EUR currency, percent-of-par quote, EUR100000 notional/0.01 tick example, European calendar/DST and expiry cut-off. | Eurex licence/sample/sequence semantics and calendar authority missing. Keep this proof branch blocked rather than claiming multi-exchange acceptance from two CME symbols. |
| AAPL and SPY options | Single-equity versus ETF contract identity, call/put strikes/expiries, per-series exercise/deliverable metadata and corporate-action adjustments. | Complete chain/reference and approved histories; exercise/deliverable must be verified per series. Never default every option multiplier/deliverable to100. |
| SPX standard and SPXW options | European cash-settlement and AM versus PM expiry timing, near-expiry behavior, global/regular sessions and Institutional classified-flow branch. | Licensed quotes/chains/Greeks plus separate classified reference/starting-position evidence. Ordinary chains cannot close the Institutional branch. |
| ES futures option, exact series selected later | Option-to-expiring-future identity, future-based pricing and series-dependent exercise/settlement instead of an equity spot shortcut. | Current series metadata/model applicability and licensed sample; do not assume all ES options have one exercise style. |

Add extension conformance fixtures for a24/7 asset pair, variable tick table and currency/lot-unit case. These demonstrate no fixed asset-class/symbol schema, not actual crypto/FX/other-market provider acceptance. Discovery indexes canonical instruments plus provider aliases, exchange, asset class, currency, contract/expiry and capability. Ambiguous roots require exact venue/contract selection; a continuous symbol is a view recipe, never a depth-book identity.

### Feature-to-input capability join - D03

This supplements the original family matrix with feed acceptance boundaries. Existing code is not tested current availability. Dataset manifests must distinguish implementation, synthetic test, dated bounded observation, licensed recorded sample and actual authorized live acceptance. Browser capability badges read these facts; unavailable actions explain their blocker without removing the feature from scope.

| Feature IDs | Required input capability | Verified local baseline / missing dependency | Recommended path and validation gate |
|---|---|---|---|
| F06/F07 price/drawings | Canonical bars or ticks, exact identity/price ladder/time/finality and calendars. | Recorded/minute charts and limited drawings; bar-only observations cannot prove intrabar order. | Preserve existing ordinary charts; add tick aggregators through P01 and metadata through S00. Independently check boundaries and restored coordinates. |
| F08/F09 conventional/delta/footprints/TPO | Valid trades, side/unknown provenance where directional, exact price bins and complete chosen interval. | SMA/approximate OHLCV profile, unknown-side quantities; actual SDK print lacks aggressor. | Source-native side first, optional separately labelled causal quote classification; seek a licensed reference trade dataset. Unknown-side footprint can render quality but cannot pass accurate bid/ask acceptance. |
| F10 tape/bubbles/Deep Trades | Execution identity/conditions/side; MBO linked aggressive/passive orders for E07. | Price/size available in bounded recording, no execution-order linkage. | Plain tape accepted separately from order-classified markers. Inspect source linking/venue semantics before E07; missing fields block that branch. |
| F11/F12 DOM/heatmap | MBP or MBO image/delta, source ordering/coverage/reset, history and depth limits. | DBO reconciliation and latest summary, no general ladder or tick/depth replay;256-event tail cannot serve history. | P02 on canonical book reducers and indexed history; conditional Rithmic expansion after gate or licensed historical MBO candidate. MBP lacks order age/queue identity. |
| F13 inferred studies | Order lifecycle, linked fills/native flags where claimed and independent labels. | No accepted native stop/iceberg evidence or detector reference. | Preserve blocked detector cards; evaluate our proposed models below against labelled cases. MBO alone is not proof of stop origin or hidden total. |
| F14 classic options | Complete selected chain, quotes/Greek units, multiplier, effective OI, underlying/as-of and pricing inputs. | QQQ/SPY bounded REST/maps, OI date unknown, proxy GEX. | Extend selection/metadata and independent pricing via P03; prefer licensed history/reference, preserve source and recalculated Greeks separately. No proxy-to-position upgrade. |
| F14 Institutional/advanced | Classified participant/buy-sell/open-close flow, initial inventory/carry if positioning claimed, timely historical snapshots/prints. | None established locally. | Budget/rights gate for Cboe or authorized derived-input reseller. Summary intervals may serve interval flow, never per-print events; initial inventory absent means absolute positions remain blocked. |
| F15 replay/patterns/backtest | Ordered durable history, availability and corrections; explicit hypothetical fill model. | Store and bar replay only. | Shared clock/checkpoints first. Simulated correctness, recorded acceptance and later live equivalence are separate. Never auto-connect to fill missing history. |
| F16 journal | Explicitly approved files/schemas/fees/currencies/optional starting positions and valuation history. | No authorized import in this request. | Proposed local import workflow below; absent permission/input blocks real journal acceptance. Analytical scenarios remain separate from accounts/orders. |
| F17/F18/F19 registry/calendar/workspace | Metadata/licence capabilities, calendar/corporate-action rules, versioned instance and view state. | Explicit instrument limits, limited calendars; bounded multi-window/named layout acceptance. | Registry/calendar and persistence contracts before scaling. Metadata rights and actual workload remain gates; window focus cannot start a provider. |

Recommend reusing the owned Rithmic owner conditionally for futures rather than adding another live session now. For independent trade/MBO history, a narrow Databento dataset estimate is the simplest candidate; no purchase is approved. Schwab remains a bounded REST candidate until independently authorized broader acceptance; its offline streamer is not a production fallback. Classified SPX data is the largest external constraint. Published costs and redistribution limits live once in [research](DASHBOARD_RESEARCH.md#r11-engineering-evidence), not in duplicated feature pricing.

### Calculation conventions - D04/D08

These are **our proposed conventions**, not Deepcharts formulas. Their added explicitness improves reproducibility and costs some source-specific adapter work. Each setting is versioned, supported across live/replay, and has independent expected values. Per-instrument overrides remain possible; a default is not a universal market rule.

| Area | Recommended starting convention | Trade-off / how verified |
|---|---|---|
| Price/quantity/time | Preserve provider raw values; canonical signed scaled integers/rationals for prices/quantities, effective tick table and separate multiplier/currency. Preserve high-resolution timestamps without unsafe JavaScript number conversion. | More conversion work; prevents fractional/negative-price and multiplier errors. Hand cases across decimals, fraction display, unit conversion, tick changes and overflow. |
| Sessions/calendars | Store UTC; use named IANA exchange zones and versioned official calendar overlays with exact open/close/auction/holiday/DST intervals and trading-date keys. Display exchange time by default, selectable user/local time. RTH/ETH/GTH are venue-defined segments. | Calendar maintenance required. No fixed9:30-16:00 futures session or weekday-only finality. Independent early-close, overnight, DST and cross-region transition cases. |
| Bars | Timed intervals half-open; daily bars use the trading session date. Preserve forming/locally closed/provider-final/corrected distinctions. Empty periods remain absent/gap or verified no-trade periods; do not invent traded OHLCV. | Less smooth visuals than forward-filled data. Independent boundary/auction/correction cases; overlays use data available at the replay cursor. |
| Non-time bars | Default trade-count counts executions, volume bars retain whole trades and close after meeting/exceeding target, with overshoot visible. Threshold splitting only as an explicit alternative retaining original execution lineage. Delta bars use absolute net signed volume and block construction when side coverage is insufficient. | Overshoot is honest but bars have variable size. Specify range/Renko/P&F reversal/wick/multi-brick conventions individually before their slice; unsupported modes stay blocked. No invented executed volume in synthetic bricks. |
| Range/Renko/P&F starting rules | Range closes on the actual execution making high-low at least the configured range; gaps may overshoot, next bar starts on the next execution. Renko candidate close-only boxes with two-box reversal; P&F candidate three-box reversal, event-order processing and no interpolation as executed trades. Suggested fixture settings: range10ticks/box4ticks. Target/reversal Vol Bars needs its own source-audited definition and remains blocked. | These are our configurable constructions, not guaranteed vendor variants. Geometry-only bricks have no invented execution quantity; footprint membership on synthetic bricks remains blocked until explicitly specified. Hand gap/multi-box/reversal and correction cases before implementation. |
| Trade classification | Native source side with documented semantics first; otherwise unknown. Optional quote-based estimate uses a causally available unambiguous bid/ask; locked/crossed/inside/unmatched prints stay unknown by default. Tick-rule fallback off. | Lower classified coverage, stronger evidence. Keep observed/inferred totals separate; measure confusion against labelled reference, not price direction alone. |
| Profiles/VWAP | Sum executed quantity at exact price bins; default one effective tick per bin. POC ties choose lower price. Default70% value area expands contiguous adjacent bins from POC by larger next-bin quantity, ties lower; report overshoot. VWAP uses execution price/quantity and population weighted variance. | Different vendors' tie/area/deviation methods may differ. Hand histogram/VWAP cases, zero weights, filters, sessions/corrections and viewport invariance. OHLCV approximation remains a separately labelled fallback. |
| Footprint/imbalance | Separate buy/sell/unknown. Default diagonal ask-at-price versus bid-one-bin-below, ratio3:1; minimum quantity is instrument-unit configuration, no universal five-share/five-contract assumption. Three adjacent qualifying bins form a stacked marker. Zero-denominator comparison suppressed by default, selectable explicitly. | Thresholds are defaults, not validated predictive signals. Hand ratios/zero/unknown/filter/grouping cases; compare alternative same-price mode independently. |
| TPO | Default30-minute session-aligned brackets; count a price bin at most once per bracket where observed execution visits it. Letters/blocks are presentation. High-low-filled approximation, if added, is separately named. | Tick input required for observed-bin coverage; minute bars cannot certify it. Hand bracket/endpoints and gap cases; venue-specific segment overrides. |
| Depth/pull-stack | Keep MBP and MBO contracts distinct. Level quantity deltas are observable; executed reduction requires supported fill linkage. Unexplained reductions are unclassified, not automatically cancellations. Reset/gap invalidates book-derived studies until an accepted image. | Some signals remain unavailable. P02 independent book sums, image/delta races, absent sizes, duplicate/corrected IDs and rebuild states. |
| Options pricing | Per-series applicability: European equity/index Black-Scholes-Merton with explicit rates/dividends; American candidate lattice with declared dividends/steps; futures European candidate Black76 and series-specific alternative for early exercise. Negative/nonpositive inputs block an unsuitable lognormal model; normal-model support is a separate specification. | More models than a universal chain formula. Compare independent closed-form/finite-difference/lattice convergence cases. Do not relabel provider Greeks as recalculated or assume theoretical hedge demand is observed trading. |
| Options units/as-of | Annual IV as decimal, declared ACT/365F calendar-time model convention, exact expiry/settlement timestamp, delta per underlying unit and gamma derivative units. Premium=price times contracts times multiplier; GEX units/sign assumptions as E27. Classic call-plus/put-minus OI convention is an explicitly labelled scenario, not dealer truth. | OI with unknown effective date cannot pass positioned as-of acceptance. Quote/Greek age, chain completeness and missing rates/dividends prevent affected calculations; no silent interpolation to complete a chain. |
| Correction/incomplete data | Append original/correction/bust events and lineage; recompute from earliest affected valid checkpoint. Default replay preserves what was available then; a separately labelled revised-history view may use later knowledge. Unknown fields remain unknown; conflicting revisions are quarantined. | Extra storage/rebuild work; prevents lookahead and silent rewriting. Independent cancel/revise/late-arrival cases and original/revised view divergence. |
| Continuous/adjusted views | Depth/prints remain exact contracts/raw equities. Continuous futures default an explicitly defined calendar roll view with markers and no adjustment; volume-triggered/back-adjusted recipes optional. Corporate-action adjusted history is a separate view with effective factors and source originals. | No single roll calendar fits all contracts. Block automatic roll selection until metadata specifies a rule; verify front/next expiry, gaps, negative prices and split/dividend cases. |

### Proposed proprietary model refinements - D01/D04

This is a calculation recommendation supplement to [E01-E39](#proprietary-study-register), not a duplicated inventory. Existing purpose/input/validation/difference fields still apply. The initial register's unspecified-calculation wording describes the preceding snapshot; candidate refinements below now provide reviewable starting models. **Every candidate is our implementation, proposed/unvalidated, exact Deepcharts equivalence unresolved.** Data/ground-truth/rights gaps keep targets blocked. Similar purpose or display does not demonstrate equivalent outputs or predictive performance.

| Referenced records | Our proposed calculation / assumptions | Independent gate and known difference |
|---|---|---|
| E06 COT/percentage | Post-extreme signed volume from the most recent observed bar high/low occurrence; percentage100 times signed quantity divided by known-side quantity in that suffix, zero denominator unavailable. Show unknown-side coverage alongside it. | Hand repeated-extreme/order/tie/zero/correction cases. Name it TradeDesk post-extreme delta; vendor percentage denominator/last-extreme semantics remain unresolved. |
| E04 Swing Profile | Candidate pivot uses two completed bars on each side, earliest occurrence for equal extrema; publish only after right-side confirmation, then apply the E03 profile to the declared confirmed swing. Provisional anchors are explicitly separate. | Independent pivot/tie/gap/confirmation/profile cases. Later-bar confirmation must not appear earlier in replay; vendor swing algorithm unresolved. |
| E08 V-Tracker | Begin with causal1s/5s signed/total quantity rates normalized against trailing60s mean/deviation. Acceleration is short minus long rate; pressure signed rate; absorption/exhaustion require separately defined price-response confirmation. Propose a2-standard-deviation context threshold only as configurable starting setting, zero variance unavailable. | Hand rate/warm-up/time cases, then held-out module labels and invalidation tests. Threshold is unvalidated; each proprietary module remains an independent target, not one synthetic score. |
| E09 Effort | Total executed bar quantity divided by max(1, absolute close-open in ticks), normalized against the prior20 completed bars; directional context uses supported signed volume, not an inferred participant label. | Independent quantity/tick/flat-bar cases and held-out calibration per range/instrument. Our effort ratio differs from unpublished NQ/40Range algorithm; zones/averages need calibrated definitions. |
| E10 Wall / E17 Absorption | Candidate level requires supported aggressive executions against a level while price advances no more than two ticks over a1s confirmation window; baseline threshold prior60s95th-percentile executed quantity. Wall adds displayed-size persistence/replenishment evidence. | Hand sequences, delayed confirmation and labelled held-out cases. No native intent/hidden quantity claim; level matching, labels and suitability across instruments remain blockers. |
| E11 IVB | Default30-minute opening range, with15/60 variants retained; recommend empirical post-range excursion quantiles calibrated on the prior60 complete comparable sessions, separately by direction/session and horizon. | Independent range/quantile examples and held-out interval calibration. Missing complete sessions blocks statistical bands; geometric range extensions cannot silently pass as statistical acceptance. |
| E14 Iceberg / E15 Reload | Report native source refresh flags only when documented. Separate replenishment candidate matches validated order ID/linked fills and renewed display; never estimates hidden total. Reload candidate detects level-size decrease then recovery within5s, starting50% decrease/recovery-to-baseline thresholds; automatic threshold variant uses causal historical quantiles. | Adversarial amendments/cancel-readds/gaps and independent labels. Matching rules do not establish native iceberg identity; data/label/automatic-calibration gaps remain blocked. |
| E16 Liquidity Scan | Weighted bid/ask sums with weight exp(-distance-in-ticks/10); normalized difference(B-A)/(B+A), zero total unavailable; optional5s time-based exponential smoothing. Order-age filter only with supported age evidence. | Hand weights/smoothing/reset/truncated-depth cases. Our scale/normalization differs from unknown vendor formula; unsupported order age blocks its filter, not all depth display. |
| E18 Stops / E19 cumulative | Stop classification requires source-native flags or an independently substantiated label definition; no confirmed-stop model proposed from visible sweeps. A separately named sweep-context proxy may be researched. Cumulative output deduplicates/retracts validated detector quantities. | Explicit stops versus unrelated sweeps and cumulative ledgers. Full stop target remains blocked absent truth; summing inferred markers does not improve provenance. |
| E20 Regime | Candidate descriptive state combines validated weighted-book imbalance and causal activity rate with declared thresholds/hysteresis. Default directional threshold abs imbalance0.2; heightened activity uses E08 normalization. States describe observed context, not participant intent. | Independent transition/hysteresis cases plus held-out regime calibration; marketing-to-installed-study mapping remains unresolved. No accuracy/completeness claim for this starting model. |
| E23/E25/E34 classified positioning | Maintain separately long/short positions from an approved initial inventory, applying classified open-buy/open-sell/close-buy/close-sell with corrections and expiry. Net-position Greek exposure then supplies the declared levels/summary algorithms. | Reconcile independent ledgers; prevent double-counting both transaction sides. Without initial inventory, only a labelled net-flow change is possible; absolute position/gamma targets stay blocked. |
| E24/E27/E29 classic exposure/hedge | Use declared classic sign scenario, spot repricing for roots and E27 per1%-spot dollar-gamma convention. Estimate hedge change as negative model-position-delta change under isolated1%-price, five-minute time and one-IV-point scenarios; expose each scenario separately. | Hand unit/sign/root and finite-difference cases; no-root/multiple-root/partial-chain cases. Modelled inventory/scenarios differ from observed dealer holdings/actions. |
| E26 Expected Move | Start with E26's S times IV times square-root horizon approximation using exact chosen horizon and declared IV selection. Default ATM interpolated IV only when valid bracketing quotes/model inputs exist; otherwise unavailable. | Independent units/horizon and empirical interval coverage; no sigma-probability promise before calibration. Vendor definition and American/futures applicability not assumed. |
| E35/E36 Net Flow/Pressure | Separate call/put classified contract flow and difference; pressure is cumulative classified market-maker buy-minus-sell quantity times multiplier times contemporaneous delta. Propose1m/5m time-based averages. Normalize source cumulative snapshots before aggregation; do not sum successive cumulative totals. | Independent class/interval/correction ledgers and exact Greek availability. Flow is not inventory, summary is not per-print history; unavailable labels block MM-named outputs. |
| E37 Sentiment / E38 Walls | Candidate sentiment: signed validated gamma regime, pressure direction and separately specified IV state. Candidate walls: declared concentration-ranking bands from validated positioned gamma, with expiry grouping/overlap rules. | Independent regimes/bands/ties and held-out interpretation. Initial inventory/calibration, source-specific IV thresholds and exact overlap algorithm remain blocked; ordinary bands do not satisfy proprietary coverage. |
| E39 Exhaustion | Research a causal pressure-extreme plus price-noncontinuation condition; threshold prior60m99th percentile, confirmation60s. Vendor-style long/short call/put action labels require actual compatible participant/open-close evidence and separately specified semantics. | Hand confirmation/warm-up/no-lookahead and held-out exhaustion labels/false alarms. Numeric starting settings are not accuracy claims; full side/action target blocked until data/labels/model acceptance. |

Other records' candidate arithmetic and independent gates already live in E01-E39. Catalog-only named studies remain blocked for detailed specification rather than assigned invented formulas. Hold out observations from parameter selection; agree measurable acceptance against a defensible truth/proxy before testing. Until that package passes, display proposed/unvalidated or unavailable, never independently validated. No detector is completed by a marketing-derived name, a synthetic fixture or a matching color.

### Workspace and visual defaults - D05

Use v16's screenshot composition as optional chart presets within flexible Dockview panels. Preserve separate movable/resizable/detachable instances and multiple independent windows. Scaling the existing three-chart safeguard to the proposed six-chart workload requires separate capacity/lifecycle acceptance, not simply removing validators.

| Interaction | Proposed default / reason | Verification / reference limit |
|---|---|---|
| Active target | Toolbar actions use the explicitly active/clicked panel, including iframe content; show instrument and instance label. Focus never silently changes designated-primary or tool data binding. | Existing native target correction retained. Exercise tab/iframe/child clicks, repeat pop-out and selection races. PDF does not establish our targeting semantics. |
| Links | Panels independent by default. Explicit named/color link groups independently enable symbol, time range, crosshair and timeframe; timeframe link off initially. Tools retain explicit primary/fixed/group binding. | Same-instrument exact coordinates; cross-market range/time only unless mapping approved. Reject loops, stale source generations and incompatible calendars; badges make binding visible. |
| Study composition | Stable IDs for each study instance; multiple overlays, lower panes and right profiles independently configured, resized, reordered, hidden or removed. A chart instance owns axes/coordinates; renderer-specific columns remain inside its composition. | Same study twice with different settings, save/restore and pop-out round trip. PDF supports composition, not every resizing gesture. Hidden calculations run only when another dependent consumer/alert needs them. |
| Presets versus layouts | Preset default adds a namespaced study group; reapply updates that group idempotently, preserving unrelated custom instances. Explicit Replace chart is a separate reversible action. Presets exclude instrument/time/source by default. | Undo/dirty-state confirmation where destructive to settings; right-click opens settings but keyboard/menu access also exists. Whole workspace snapshot owns arrangement/windows/link groups and instance IDs, not captured market data. |
| Window lifecycle | One owner, multiple distinct children; repeat detach focuses existing child, return/close docks that instance without closing siblings. Main close closes owned children; saved external panels restore docked, then user may reopen children. | Preserve approved behavior; same-origin handles and owned-window registry, crash/orphan recovery, mixed-DPI and monitor-loss cases. No automatic popup/provider startup during restore. |
| Persistence | Keep versioned origin-local named workspace library and separate versioned preset library initially; atomic writes, explicit named overwrite, migrations preserve original bytes. Export/import later validates schema/size/capabilities. | No migration silently edits legacy state; unknown fields/unsupported studies preserved with warnings, corrupt data quarantined. Browser storage portability is limited; runtime-file backup/export needs a separate accepted migration slice. |
| Theme | Shared semantic dark theme default across windows, optional light; positive/negative/unknown/stale distinct by label/pattern as well as color. Neutral unknown-side rendering and visible delayed/replay status. | Contrast/keyboard/zoom/mixed-DPI checks. Source screenshots guide hierarchy, not exact color accessibility or hidden interactions. |
| Shortcuts/alerts | Command palette and visible equivalents; configurable focus-scoped shortcuts, no trading bindings. Seven v16-inspired preset commands remain configurable; Space controls replay only in replay context outside text input, Escape cancels drawing. Local sound/popup/history only. | Input focus/repeat/accessibility tests and cross-window alert dedup. Replay alerts suppressed by default and explicitly opt-in; external delivery requires separate authorization. No guessed vendor key map. |

### Shared architecture and lifecycle - D03/D04/D07

Recommend a single local backend data owner with view leases and an independently authorized recorder lease; do not create per-window provider sessions. A view's close releases its lease, not the operator's recorder. Startup, reconnect/login and recorder restart remain explicit authorization actions. Credentials never enter rendering, workspace state or exported datasets.

| Boundary | Responsibility and stable contract | Dependency / trade-off / verification |
|---|---|---|
| Provider adapters | Decode a specific source/version and declared capability, validate limits and translate events; preserve raw symbol/provenance. No analytics/panel decisions in adapters. | Separate read-only market-data API from future execution/account modules. Adapters are not interchangeable where fields/rights differ. Refused/unknown fields, schema change and finite lifecycle tests. |
| Instrument registry | Canonical immutable identity plus effective-dated tick/quantity/multiplier/expiry/exercise/settlement/calendar/adjustment metadata; aliases and searchable capabilities. | Prevent hardcoded symbol policies; metadata-source rights remain required. Ambiguous alias and adjusted-contract tests; capability can change without host rebuild. |
| History/ingestion | Append validated immutable events/corrections and quality transitions; acknowledge after durable transaction. Separate latest projection. Preserve source/receipt/commit-availability time and native sequence versus local ordinal. | Evolve current SQLite rather than replacing it blindly. Source ID missing means confidence unknown, never invented uniqueness. Crash/durable acknowledgement, duplicates/conflicts and fail-closed overload tests. |
| Subscription owner | Share upstream lease by provider/session/exact instrument/capability union; retain separate per-consumer filters. Backend delivers projection versions and ordered ranges to children/tools. | Explicitly bound authorized subscription budgets; union cannot silently request an unapproved entitlement. Observe one upstream lease across repeated windows and release order; recorder lease unaffected. |
| Analytics | Pure versioned reducers consume canonical events and metadata, produce bars/bins/book/tiles/studies with input-quality lineage; computation off UI through batching/worker processes where measured. | Reuse identical reducer in live/replay; dependency graph rejects cycles. No separate screen math. Reference expected values and deterministic hashes; exact prices/totals, declared floating tolerances for models. |
| Replay | One session clock and epoch across opted-in symbols; deterministic committed-availability order, native per-stream sequencing where known, stable local ordinal ties. Independent replay groups optional later. | Cross-provider timestamps do not prove a global exchange order. Seeking applies only data available by cursor; resets generation/cancels old queries, restores reducers from compatible checkpoints. Live and replay use same projection contract. |
| Rendering | Existing LC for ordinary charts and compatible custom overlays; specialist Canvas2D footprint/heatmap/DOM adapters share identity/coordinates/quality/hover contracts. GPU path only after a measured failing hotspot. | Keep vendor/library selection reversible. Worker/offscreen support verified before use; immutable projection batches/tiles, visible-window culling and bounded caches. Renderer round trips cannot change analytical totals. |
| Workspace/tool state | Versioned descriptions own placement/bindings/settings/renderer choice, never transport secrets or truth data. Independently installed tools consume state/history capabilities via runtime discovery. | No static registry edit/host rebuild for a tool. Unknown versions/fields withheld or preserved, failed save retains old state; disposal/refcounts and migrations tested. New backend capability may require deployment. |

Reconnect gaps create explicit invalid/rebuilding intervals; new image repairs current book only, not missing historical prints. Source heartbeat, last market event, session halt/closed state and delayed-feed cadence are separate freshness facts. Propose a5s transport-silence indicator only for sources expected to heartbeat faster than that; adapt to source cadence. Never mark a quiet closed market stale solely because no trades occurred. Slow UI may coalesce display updates with counters; canonical ingestion must not silently drop data. On queue/disk failure mark incomplete and stop admission safely rather than claim lossless data.

Language/runtime default: extend the existing Python recording/reducer backend as authoritative numerical owner, with the Node hub serving/control-routing versioned local contracts; browser workers perform bounded presentation/tile work, not a second independent truth calculation. New analytics use the same backend reducer for live and replay. Avoid a parallel JavaScript/Python reimplementation of every study or a new distributed service. Benchmark batching/IPC/database versus reducer time before adding processes or changing an engine; language choice can be revised at a measured bottleneck without changing consumer contracts.

Future Schwab trading would be a separately deployable, explicitly authorized execution service with its own intent/account/order audit contracts and permission boundary. Read-only analytical data contracts remain usable without it. No current order interface, account permission or execution implementation is authorized by planning for this boundary.

### History, replay and measurable workload - D06/D07

Recommend daily source/venue partitions with indexed instrument/availability/sequence ranges, versioned manifests/hashes and validated checkpoints. Start with partitioned SQLite and one batched writer as the simplest extension of current storage; benchmark before selecting compressed columnar/archive formats or another engine. No distributed broker is justified for this single-user local desk. Keep originals and derive replaceable caches; the existing10000-event cap/full reopen/256-tail must not become production history assumptions.

Proposed working-set horizons: depth/book hot replay five sessions, tick trades twenty sessions, options/as-of snapshots ninety calendar days, bar summaries one year; pinned proof/review datasets and original archives preserved. These are accessible-cache/ingestion planning horizons, **not deletion approval**. Source entitlements may limit what can be retained. Default no automatic eviction of originals; if a future authorized capture exceeds the agreed disk budget, stop capture safely and ask for a retention decision. Before budgeting, measure actual bytes/event, index/checkpoint size and compression. Example assumption300bytes/event at10000events/s is10.8GB/hour before indexes/checkpoints/compression; five sessions of dense depth can therefore be hundreds of GB. This is sizing arithmetic, not a measured provider rate.

Checkpoint starting rule: only valid state, every30market seconds or250000 committed events, whichever first; include per-stream offsets, open bars/book/study state, metadata/model/settings hashes and clock. Tune after measurement. Seek loads nearest compatible checkpoint and bounded indexed ranges; never materializes all retained history into UI memory. Options capture retains contract/Greek/IV/OI availability and corrections, not just rendered levels. Live view, synchronized replay and labelled revised-history mode are distinct states. Playback speed changes wall time, not reducer results or event order.

The following are **proposed acceptance targets**, not guarantees or measured current capacity. Hypothetical reference: at least eight CPU cores,32GiB RAM, local SSD and two4K/60Hz displays on Windows/current Chrome. Actual hardware/version is unverified; the read-only hardware query was unavailable. Measure the real baseline before adopting targets; if it differs, adjust the test target openly rather than claiming a pass.

| Workload / target | Proposed value | Why / measurement |
|---|---|---|
| Steady dense stream | Twelve underlying instruments total; two full published MBO books, two MBP books, other trade/BBO streams;10000 aggregate events/s for30min. | Meaningful concurrent pressure without pretending it is measured market peak. Replay a rights-approved reference at native rates too. Keep full book; visible window may show500 levels, not truncate truth. |
| Burst / recovery | 50000 aggregate events/s for10s each minute; injected gap/reset/correction and slow-consumer/storage failure cases. | Exercise bounded queues/backpressure. Zero silent canonical loss; rejected input makes coverage invalid. Synthetic capacity does not prove real-provider completeness. |
| Desk composition | Six chart instances with two footprints/two heatmaps/two ordinary charts; read-only DOM/tape/options panes and up to twelve additional study/tool instances, distributed across main and three children. | Tests beyond today's three-chart limit with mixed renderers and independent duplicate studies. Capacity remains a measured setting, not permanent ceiling. Include detach/redock/save/seek while ingesting. |
| Options subworkload | Three underlyings, up to5000 selected contracts total across expiries, ten60s as-of updates plus one classified interval replay branch when licensed. | Bounded chain/model cost, not full OPRA subscription. A1m classified source is delayed; local calculation latency excludes its publication delay. |
| Visible responsiveness | Pan/click p95 at most100ms; durable-projection-to-visible p95 at most200ms and p99 at most500ms. Foreground dense view at least30fps, p95 render frame at most33ms. | Interactive starting goals; provider/network latency measured separately. Use monotonic stage timing and screenshots/frame telemetry, repeated runs and worst bursts, not a single average. |
| Seek/start | Warm indexed30min seek p95 at most1s; cold six-hour/twelve-symbol selected replay start at most5s with progressive readiness. | Pushes bounded checkpoint/index design. Warm/cold and data sizes labelled; cancelled seeks cannot later overwrite current epoch. Incomplete branches never masquerade as ready. |
| Memory/soak | Combined browser windows at most2GiB private working set; backend/reducers at most2GiB; no sustained unbounded growth over2h. | Proposed4GiB active-budget starting point leaves room on hypothetical32GiB machine. Measure whole process group, not JS heap alone; report cache growth/GC/CPU/long tasks. No GPU assumption. |

Unseen windows reduce paint cadence; calculations/history remain correct. Background-tab throttle and parent/child close behavior are explicit tests. If Canvas2D/LC misses targets, profile binning, query scans, inter-process copies, tile cache and drawing separately; choose the smallest fix. GPU becomes a candidate only for a proven rendering bottleneck, with fallback and identical numerical acceptance.

### P01-P03 in plain English and delivery sequence - D06

Proofs are permanent production components with independent examples, a real UI, saved settings, quality/error states and manifests. They are not disposable demos. Existing [detailed proof contracts](#multiasset-proof-contracts) remain the pass/fail owner; this table explains dependency order.

| Proof | What it demonstrates | Dependencies / pass and fail | Later features |
|---|---|---|---|
| P01 | We can turn ordered executions into correct bars and price-bin buy/sell/unknown totals, and get the same result after seek/correction. | S00/S01, explicit P01 conventions and hand examples; then licensed labelled trades for classification acceptance. Pass exact quantity conservation/boundaries/rebuild and rendered/persisted states; fail fabricated side, lost/duplicate volume or lookahead. | Footprints, profiles, tape, VWAP/delta/statistics, pattern inputs and non-time bars. Synthetic pass permits only mathematical acceptance, not full market evidence. |
| P02 | We can reconstruct and replay a trustworthy book, ladder and heatmap through image/update/reset races without losing state or hiding missing history. | S00/S01 and venue-appropriate MBP/MBO/reference; synthetic sequences can precede P01 finish, real history/latency gate remains separate. Pass independent levels/tiles/checkpoint equality, honest gap states and measured workload; fail snapshot-as-history or silent drops. | DOM, liquidity history, pull/stack, order-age profiles and advanced MBO studies; P02 alone does not validate stop/iceberg accuracy. |
| P03 | We can price/aggregate options with correct identity, multipliers/signs/as-of timing, and distinguish modelled chain exposure from classified flow/positions. | S00/S01, explicit model conventions, licensed chain/Greek/contract reference. Classified branch also needs rights/classes/initial inventory. Pass independent numeric/expiry/as-of and ledger checks; fail cumulative-strike crossing labelled spot neutrality or missing position inputs passed as dealer truth. | Classic/Institutional Gamma profiles, hedging/scenarios, expected move and option-flow/pressure studies. Unavailable classified branch stays blocked. |

Backtest starting model for E12/E13/S10: a signal becomes eligible only after all required inputs/confirmation are available. Hypothetical market entry uses the next eligible ask for a buy or bid for a sell, plus one effective tick adverse slippage per leg as a configurable test default. A trade-only fallback uses the next print plus adverse slippage and is explicitly a lower-evidence estimate. Fees are user-supplied or net results unavailable; zero fees are never silently assumed. Limit/stop/queue models remain blocked for exact specifications. Hand-worked ledgers validate this model, not real fill likelihood. Preserve signal, quote/print, price, slippage/cost and availability lineage in every hypothetical result; no broker call or order event is produced.

Recommended order is S00/S01, P01, P02, P03 classic; plan classified procurement/rights concurrently, implement it only after approval/data readiness. Offline foundation, rendering, workspaces, independent calculations and existing licensed/synthetic samples need no RAPI restart, once their slices are explicitly approved. Provider-dependent field/real-session acceptance remains blocked; do not repeat diagnostics or connect another provider to unblock a proof automatically.

Each slice below is **PROPOSED and requires its own bounded implementation approval**. Adopt planning defaults first, then review a complete scope with dataset/rights and independent expected values. Each slice includes UI, persistent versioned settings, error states and tests; no slice can mark missing data branches complete. IDs S00-S12 are roadmap IDs, not replacements for approved historical workspace Slice1/Slice2/Slice3.

| Slice / coverage | Calculations and usable UI | Persistence / error states | Checks and gate |
|---|---|---|---|
| S00 Registry/calendar/contracts (F17/F18) | Search/resolve exact instrument, effective tick/units/expiry/session/adjustment metadata; read-only capability/source badge. | Versioned metadata/cache, alias lineage; ambiguous/unavailable/stale metadata blocks dependent calculation. | Independent multi-market/DST/expiry/tick/negative-unit examples; offline approval only, authoritative-source branches separate. |
| S01 Durable history/shared clock (F15 foundation) | Canonical event/correction/book reducers, shared leases, indexed replay/seek/quality inspector and progress UI. | Partitions/checkpoints/manifests, epochs; gap/rebuild/disk/queue/corruption states, no original deletion. | Hand sequences, crash/ack/dedup/correction/seek equality and cross-window lease tests; existing provider owner gated. |
| S02 P01 charts/true footprints (F06/F09) | Time/trade-count/volume/delta builders and independently calculated footprint bins/ratios in ordinary/specialist chart views. | Chart settings/bin/filter/aggregation version; unknown-side/missing/forming/corrected and unsupported-bar states. | P01 hand/recorded/browser criteria and repeatable workload. Range/Renko/P&F must get complete separate algorithms within slice scope before accepted. |
| S03 P02 DOM/heatmap (F11/F12) | MBP/MBO ladder, time-price tiles, pull-stack/book-speed with supported removal cause, independent profile columns. | Visible range/intensity/columns and source capability; invalid image/gap/stale/rebuilding states. | P02 book/tile/seek reference plus pop-out/workload; real historical MBO branch blocked until sample/rights. |
| S04 Profiles/tape/statistics (F09/F10) | Volume/delta/visible/custom/swing profile, TPO, hover/tape/bubbles and per-candle stats; each named study separately accepted. | Profile anchors/session/filter/styles, quality lineage; estimated versus exact bins/COT/side/order linkage explicit. | Independent totals/POC/VA/VWAP/brackets/groupings; no Deep Trades acceptance on plain prints. |
| S05 Workspace/drawing/preset composition (F07/F19) | Active targeting, optional link groups, full drawing edit/undo, independent overlays/panes/right profiles, themes/presets/shortcut UI. | Separate workspace/preset/annotation versions; atomic migration, orphan/monitor-loss/corruption/unsupported-instance recovery. | Native multi-window/iframe/save/restore/accessibility/mixed-DPI and six-chart capacity acceptance. Can follow S00 and run independently of unavailable provider data. |
| S06 Conventional studies/local alerts (F08) | Audit/implement each catalog study explicitly, parameter panel, dependencies, local condition editor and deduplicated alert history. | Versioned formula/warm-up/range and alert settings; missing input/cycle/gap, replay suppression and calibration labels. | Independent values for each variant, condition truth tables and browser instances; catalog-only targets remain blocked until specified. |
| S07 P03 classic options (F14) | Chain discovery/expiry selection, independent repricing/Greeks/GEX/levels/expected move/hedge scenarios, multiple profiles/panes. | Model/input/sign/as-of/selection version and manifests; incomplete-chain/unknown-OI/unsuitable-model states. | P03 classic numeric/expiry/root/correction/browser checks, licensed equity/ETF/index/futures-option cases separately gated. |
| S08 Institutional classified options (F14) | Licensed interval/print/classified-ledger projections and applicable E23-E39 visuals, original versus corrected history. | Source-effective schema, position baseline/carry/quality; unavailable labels/inventory/delivery or licence states block corresponding outputs. | P03 classified reconciliation, no double counts/future leakage; separate data/purchase/provider approvals prerequisite, not inferred from S07. |
| S09 Proprietary flow/MBO models (F08/F13) | Versioned proposed model modules, inspection of evidence/confirmation/confidence and blocked-state study cards. | Model/calibration/dataset hashes, independent settings/alerts; unknown native/inferred identity and invalidation visible. | Hand predicates plus held-out labelled validation for each retained target. No synthetic-as-detector-accuracy or vendor-equivalence claims. |
| S10 Pattern builder/backtester (F15) | Typed expression editor, shared replay and inspectable hypothetical ledger using explicit fill/cost model, result/timing inspection. | Versioned expression/model/settings/results/dataset; missing bars/ambiguous fills/warm-up cause explicit unusable results. | Truth tables, independent worked ledger, no lookahead, cost/slippage sensitivity, browser persistence. No actual orders/accounts. |
| S11 Approved-import journal (F16) | Mapping/preview/dedup, FIFO/alternative lot-matching, realized reporting, tags/review and optional input-supported observational risk. | Approved local input provenance/currency/fee/schema, immutable corrections, sensitive retention/export; unknown starting lots/FX/valuation unresolved. | Independent PnL/flip/fees/duplicate/revision examples and UI round trips; actual import permission separate. Can be scheduled earlier if user prioritizes. |
| S12 Completeness/extension/soak closeout (all) | Source-version-to-behavior ledger; cross-symbol overlay/discovery/scan/correlation extensions, retained blocked capabilities, reports and sustained desk use. | Backward migrations/presets/settings export and reproducible manifests; source/licence/model gaps remain explicit. | Complete per-item disposition, native full-workflow/extension/two-hour soak, performance/reference acceptance. Whole destination remains incomplete while requested capabilities are blocked. |

### Journal defaults and account boundary - D09

Recommend explicitly approved local CSV/JSON imports first, with user-visible schema mapping, preview and confirmation of the exact file/source. No current private file, account or trading-history access is authorized. Preserve input copies only with permission, outside Git; hash/provenance/dedup/version and parse errors make every reported trade traceable. No sensitive original paths/identifiers in shared exports by default; sharing is separately authorized.

Default matching FIFO within exact instrument/currency, with selectable explicit-lot rules later. A reversal closes existing lots then opens the remainder; unmatched starting positions block affected realized PnL until an approved opening-lot record exists. Gross realized PnL is signed(exit-entry) times matched quantity times contract multiplier; subtract explicit fees. Unknown fees produce gross-only reporting, not assumed zero net costs. Keep currencies separate until an approved dated FX source is supplied. Exercise/assignment/adjustment events require explicit records and deliverables, not inferred option trades.

Start with realized ledger, tagged reviews, win/loss distributions and realized cumulative PnL drawdown. Return percentages require approved starting capital; unrealized PnL/exposure/scenario risk need approved positions and valid valuation inputs. MFE/MAE use available history with its resolution/coverage label; minute highs/lows cannot pass exact tick-path excursion acceptance. Profit factor with no losses is undefined/unbounded, not an arbitrary finite number. These are analytical reports only. No orders, copy actions, liquidation, risk limits that alter accounts, or broker-account connection follows from their existence.

### Small set of user choices and approval gates

Technical defaults above are recommendations; do not ask the user to choose every normalization, storage engine or renderer. The inputs that materially change scope/cost/order are:

1. **Data budget and licensing use:** monthly ceiling plus one-time historical/reference allowance; intended private/professional/internal/external use. Direct C1 minute classifications are expensive; authorized derived/reseller rights/cost and starting-inventory sufficiency remain unknown. Personal/nonprofessional status cannot be inferred from job title or private use.
2. **Major desk workload:** accept the proposed six-chart/three-child/twelve-symbol reference, or supply the typical larger/different arrangement/monitors/history. This sets performance acceptance, not a permanent panel/symbol ceiling. Existing main-close/docked-restore decision is already approved and need not be asked again.
3. **Journal priority/input:** defer by default; if desired earlier, select and explicitly authorize a source/format. A planning preference grants no account/history permission.

Review can adopt the engineering defaults and roadmap. It still does not authorize implementation. Next concrete approval candidate is S00/S01 with an exact offline dataset/metadata list, deliverable UI, migration boundaries and acceptance criteria; no feed restart or purchase. Further data procurement/live acceptance remains separately gated. [RAPI stop point](../STATUS.md#oct7-continuity) and preserved originals remain in force. Stop for review.

<a id="acceptance"></a>
## Acceptance rules

Workspace extensibility acceptance follows the [approved architecture direction](#workspace-architecture), with concrete flexibility requirements and implementation still separately approved/TBD. Fixed versus flexible layouts are not a permanent binary constraint; test the adopted extension cases rather than equating today's baseline with the destination.

Every approved implementation slice states visible outcome, independent expected values, actual checks, limitations and next action in STATUS. Browser acceptance covers source/timeframe/seek races, failed-source identity, stale/future/missing withholding, persistence, disposal, drawing coordinates, resize and accessible labels. Use meaningful tests rather than implementation-mirroring assertions. Existing test counts remain dated evidence, not checks rerun for this document.

Label synthetic, recorded observation, verified completed bar and actual provider/session acceptance separately. Age/persistence, HTTP 200, realtime flags, complete row counts and hash consistency do not authenticate finality or full sessions. Future real completion acceptance must specify provider closure/correction semantics, availability timing, late revision handling, expected session coverage and independently checked examples before permitting prep/session levels. Compare against known finalized expected values and test incomplete/forming/corrected/wrong-contract/gap cases. Full CME/session/extended-hours/tick/depth acceptance remains pending.

Keep offline startup/export independent of credentials/providers and bind the hub to 127.0.0.1. This documentation approval authorizes no implementation, provider/credential operation, server start, account/order action, schedule, push, deletion or commit.

## Blank feature-entry template

### TBD - Feature name

- **ID:** TBD.
- **Name:** TBD.
- **Trading problem:** TBD.
- **Status:** TBD; no implementation approval implied.
- **Interaction / placement:** TBD.
- **Research links:** TBD.
- **Required data:** TBD.
- **Licensing / cost:** TBD.
- **Dependencies:** TBD.
- **Rendering ownership:** Lightweight Charts native: TBD; official plugin: TBD; custom primitive/series: TBD; app UI: TBD.
- **Missing / stale / incomplete / corrected behavior:** TBD.
- **Acceptance:** TBD.
- **Owner:** TBD; identify proposed role versus assigned person.
- **Priority:** TBD.
- **Decision reference:** TBD; record explicit approval scope/date before approved status.
- **Exclusions:** TBD.
