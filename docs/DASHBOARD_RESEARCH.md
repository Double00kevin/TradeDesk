# Dashboard research

Research log opened 2026-10-05 America/Chicago (Central). This file owns dated research notes, platform references, sources and open questions. [DASHBOARD_DESIGN](DASHBOARD_DESIGN.md) owns the baseline, rules, feature entries, roadmap and acceptance; [STATUS](../STATUS.md#current-backlog) owns the single current execution backlog. No platform feature research was performed in this documentation slice.

<a id="research-process"></a>
## Research to feature process

Add a dated stable research ID, user problem, inspected source or explicit unverified reference, observations, uncertainty and open question. Research alone authorizes no implementation. To promote an idea, add a **proposed** feature in [the structured design feature entries](DASHBOARD_DESIGN.md#features) linking this ID, with bounded behavior, dependencies, proposed role owner and acceptance. Explicit user approval of that specific implementation slice is needed for **approved** state, with scope/date/evidence and a STATUS backlog link. Implementation checks support **implemented** state with limits. Keep raw notes and sources here instead of copying them into feature entries; rejected/deferred ideas stay dated here. October 5 approval is documentation/tracking only.

<a id="r01"></a>
## R01 - Incremental platform inspiration - 2026-10-05 Central

User-named references: TradingView paid, thinkorswim, Sierra, Bookmap, ATAS, Jigsaw, deepcharts, openmarket.xyz, SpotGamma and MenthorQ. These are research prompts, not a verified capability comparison or approved feature commitments. Paid tiers, licenses, APIs, costs, supported instruments and entitlements have not been researched here. No unsupported platform capability claims or guessed product links are added.

Questions to investigate one at a time: Which chart organization/study/drawing interaction removes a real friction in UI01-UI06? Which profile/order-flow visual answers a defined observation question with available data? What options context belongs on-chart versus a research panel? What session-review workflow should connect UI09 to the desk? For each, inspect an official source or user-provided example, capture its date/tier and explain the useful adaptation rather than promising a clone. Choose a first workflow with the user before widening scope. [Design F04/F05](DASHBOARD_DESIGN.md#features).

<a id="r02"></a>
## R02 - Lightweight Charts core release evaluation - 2026-10-05 Central

Parent research verified [official core v5.2.1 release notes](https://github.com/tradingview/lightweight-charts/releases/tag/v5.2.1): released August 12, 2026. Repository [package.json](../package.json) and [package-lock.json](../package-lock.json) remain at 5.2.0; [historical stack decision](../DECISIONS.md) already records that version/provenance. This slice did not repeat online research or change dependencies.

Reported patch fixes include hover performance, an active crosshair with a shorter replacement multiseries dataset exception, autoscale restoration, larger-marker positioning and Area/Baseline hover layering. No breaking change is listed in those release notes. The [official September 16 plugin release](https://github.com/tradingview/lightweight-charts/releases/tag/plugins-2026-09-16) does not change the core version. Do not conflate core, panes/primitives/custom-series APIs, official or third-party plugins and application-owned symbol search/watchlist/timeframe controls/indicator calculations/drawing interactions/layout storage/datafeed.

Open questions: which fixes matter to current series and source replacement paths; whether public typings/build output or attribution changes affect the wrapper; whether plugins add useful behavior without lifecycle/performance/maintenance costs. Recommendation: separately approve a bounded core evaluation, then explicitly decide whether to upgrade. Any approved upgrade requires existing chart/replay/drawing/resize/source-replacement/disposal regressions. [Design F03](DASHBOARD_DESIGN.md#features), [backlog](../STATUS.md#slice-charts-evaluation).

<a id="r03"></a>
## R03 - Source-confirmed frontend issues - 2026-10-05 Central

[chart-host.ts](../src/chart-host.ts) line 10 hardcodes shared minMove=0.25 and precision=2. User-approved backlog target: NQ/ES 0.25, QQQ/SPY 0.01 following the active instrument. [main.ts](../src/main.ts) line 14 hardcodes an NQ accessible chart label despite source/instrument changes. These are code-review findings; no browser reproduction or fix occurred in this slice. Keep instrument formatting separate from underlying stored price precision and avoid rounding source observations. [Design F01/F02](DASHBOARD_DESIGN.md#features) links separate future slices.

<a id="r04"></a>
## R04 - Finality and preserved-data constraints - 2026-10-05 Central

Source review found existing REST/archive session/options withholding in [analytics.mjs](../src/analytics.mjs) lines 33-34/71-72, explicit finalized-minute prep gating in [prep.py](../engine/prep.py) lines 56-70, and artificial archive replay time in [history_sample.py](../engine/history_sample.py). No missing-finality fix is proposed for this slice. Future research must establish actual provider close/correction and session semantics before promoting observations into prep or order-flow truth. Preserved depth/MBO bytes alone do not enable reconstruction. [Design acceptance](DASHBOARD_DESIGN.md#acceptance) and [provider boundary](../STATUS.md#provider-boundary) own the resulting requirements.

Open questions: provider-supported completion evidence and late corrections; full CME/extended-hours calendar/coverage; tick side/identity; depth snapshot/sequence/MBO recovery; options OI/expiry/universe/freshness. Rithmic-specific evaluation awaits the SDK email and rights/entitlement review. No provider calls, credential operations or paid evaluations are authorized by research entry creation.
