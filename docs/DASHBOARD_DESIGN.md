# Dashboard design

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
