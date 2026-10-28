<a id="oct10-shared-host-decision"></a>
## Current decisions — October 27, 2026

<a id="oct27-wave1-deployment"></a>
**Wave 1 deployment (Kevin, October 27, 2026).** Kevin approved the bounded Wave 1 deployment in chat on the evening of October 27 — the one wave-level decision the [operating policy](AGENTS.md#operating-policy) requires for the high-risk PR #89 (provider bridge): PR #89 was merged under the gate at 18:57 CT, pinned to its reviewed head ed3b3f3 (merge b6e9b16). At about 20:30 CT he moved the install from its scheduled window (October 28, 16:05–16:55 CT) to that evening, accepting the extra live-recording interruption (measured afterwards: 10.9–13.1 s per CME future) with every other safeguard kept; installed 20:42 CT by the guarded script. Record: [install handoff](docs/handoff/2026-10-27-wave1-install.md), [STATUS](STATUS.md#oct10-resume). The one-time task `tradedesk-wave1-install-20261028` is disabled and is not re-enabled without Kevin.

<a id="oct26-product-direction"></a>
**Product direction (Kevin, October 26, 2026; recorded in PR #88; approved in principle by Kevin the same day with the three adjustments recorded below, effective at the merge of PR #88 under the gate).** TradeDesk is Kevin's own advanced, local, multi-market trading analysis platform — an evolution of the existing project, not a restart or rewrite. It incorporates the best capabilities and ideas of DeepChart Pro, DeepDOM, DeepGamma and other leading platforms through TradeDesk's own transparent implementations, calculations, workflows and ideas; those products are references and inspiration, not a product to clone, and Kevin wanted this platform before many of them offered their current functionality. Long-term objectives (approved as objectives, not as immediate authorization): professional multi-asset charting, studies and drawings; advanced DOM, footprint, order flow, liquidity heatmaps, depth analytics and volume analysis; reliable data, recording, history, replay, backtesting, alerts and journaling; options and gamma-exposure analytics including custom GEX models, relationships, levels and flow; embedded AI that reads actual market data, interprets several signals, uses TradeDesk's tools and explains its findings; an extensible architecture. Analysis only.

- *Zero-purchase-first.* Development is public-information-first (public research, exchange and market-data documentation, documented methods, suitably licensed open source, our own models, our existing feeds). Buying DeepCharts or reproducing proprietary vendor calculations exactly is not a prerequisite for completion. A commercial reference is recommended for purchase only when it would resolve a specific, important uncertainty that public research and independent testing cannot reasonably resolve. No commercial product is purchased, installed, launched or reverse-engineered for this work, and REA is not executed against one, without Kevin's decision.
- *Equivalence.* Internal TradeDesk acceptance and equivalence to a commercial product are separate concepts and stay separate. A different calculation is not automatically a defect; if our implementation delivers the approved analytical purpose and is accurate, explainable, independently testable and reliable, it may be the preferable TradeDesk implementation. Missing market data and missing software functionality are recorded as different things. The October 7 equivalence policy below stays in force (our implementations, labelled ours, never claimed vendor-equivalent).
- *Completion.* A capability is complete only when its intended functionality works, its calculations are independently validated, its actual TradeDesk UI behaves correctly, its data limitations are understood and it works reliably within the integrated platform. The 220-row acceptance history is preserved; no row state changes without new evidence. Gates are the existing ones ([operating policy](AGENTS.md#operating-policy)); no new testing cycles are invented.
- *Order.* [Three outcomes](PROJECT.md#product-outcomes): Foundation (V1, the immediate engineering priority; the approved V1 work continues, no second implementation branch) first. After V1, Capabilities (the remaining rows, then improvements by analytical benefit on the current architecture; improve existing features before duplicating) and Differentiation (custom GEX and embedded AI: architectural requirements protected now) are prioritized together by analytical value, dependencies and practical importance; GEX and embedded AI are not postponed automatically until every remaining row and vendor-inspired improvement is complete. Existing scope and acceptance obligations stay intact.
- *Adjustments on approval (Kevin, October 26, 2026; three adjustments plus a documentation-accuracy instruction).* (1) G1–G3 (custom GEX) and A1–A3 (embedded AI) are **committed future product milestones**, tracked in [PROJECT](PROJECT.md#differentiation-milestones) and kept separate from the 220-row Complete count until each acceptance contract is defined; this is not authorization to implement them, and they are never optional ideas. (2) The sequence above. (3) The DeepChart v16 material is visual inspiration, not a mandatory final UI design. (4) Documentation accuracy: the 66 open rows are 56 BUILT, 9 PARTIAL and 1 UNRESOLVED — never described as all fully built; STATUS records the October 26 desk events (memory exhaustion, unexpected shutdown, recording gaps, the live-checkout installs) with reported and independently verified state distinguished.
- *Superseded by this decision:* the October 10 product sentence "one local desk modelled on Deepcharts Pro + DeepDOM + DeepGamma" and PROJECT's former destination sentence "covering Deepcharts Pro + DeepDOM + DeepGamma Institutional-style functionality" (both now read: TradeDesk's own platform with those products as references; the retained rows stay as TradeDesk's own objectives); the reading of the October 26 parity assessment under which "functional equivalence with the commercial products" was the goal (the four-class research stays as research). *Not superseded:* the October 17 purpose and appendix decisions, the October 21 direction to build the full Complete scope, D02–D10, the October 7 equivalence policy, every safety, licensing, market-data and execution boundary, and the October 25 operating policy.
- *Open decisions for Kevin* (listed with context in the [reconciliation report](docs/handoff/2026-10-26-product-direction-reconciliation.md); the rows-now-or-later question is decided by adjustment 1 above): the acceptance contracts of G1–G3 / A1–A3, each approved when Claude drafts it; whether he holds or wants a DeepChart / DeepDOM licence for a side-by-side observation (spending; otherwise none is planned); the Deep Trades (E07 / F10.04) data check that may return those rows from the appendix; the DeepGamma catalog 14 + 5 name mapping; backtest bracket simulation (October 17 chose simple settings); a shipped template / workspace starter pack; chain-capture retention beyond 30 days; F03.

**Product (October 10; wording updated October 26).** One local desk — TradeDesk's own ([vision](PROJECT.md#product-vision)), with DeepChart Pro, DeepDOM and DeepGamma as references and the DeepChart v16 release notes as visual inspiration, not a mandatory final UI design — analysis only, any instrument the feeds carry. Live futures: R|API+ 13.7 in R|Trader Pro plug-in mode (no second Rithmic login). Offline: labelled simulator and recorded replay. Startup is one click: `TradeDesk.cmd`.

**Bridge.** The desk's own stdio bridge (`scripts/rithmic_bridge`), same app identity `kehi:TradeDesk.RithmicBridge` 0.1.0. The R|Trader Pro login is saved once in Windows Credential Manager (target `TradeDesk/Rithmic`) and read only by the bridge. MD + IH logins only; no trading-system/PnL login and no order API. The first desk build backed up the five restored binaries of the earlier Python-recorder path to `runtime/rithmic-live/bin.before-desk`; that path (`scripts/rithmic_connection.py`, `start-workspace.mjs --shared-host`) is superseded and needs those older binaries if ever used again.

**Scope ownership.** [PROJECT.md](PROJECT.md) is the single master agreement and complete feature/study/progress checklist. The defaults below are decision provenance; changes must update PROJECT. Full delivery remains partial, including catalog/model/data/acceptance gaps.

**October 17 scope decisions (Kevin).** (1) Purpose: personal research and analysis desk for all markets, not limited to intraday futures. (2) Development resumes: continue the ordered plan to completion without per-step approval; cloud sessions deliver feature branches, Kevin merges. (3) 18 BLOCKED rows that need licensed data move to PROJECT's appendix, outside Complete; the 16 definition-blocked rows stay, each needing a written definition and pass/fail validation criterion before code, or they move to the appendix. (4) F15.05/E13: yes, simulated costs with simple settings. (5) Windows/browser acceptance of the October 14–15 layers comes before the next feature batch. No new data spending.

**Adopted defaults D02–D10** (Kevin asked for the defaults, not per-item questions):

| | Adopted |
|---|---|
| D02 markets | Generic registry: any exchange/product Rithmic or Schwab carries (35 built-in futures products plus live reference data). ES/NQ are test cases, not limits. |
| D03 data/rights | $0 new spend: existing Rithmic (through R|Trader Pro) and TradeDesk's own Schwab login. Options come from Schwab chains (QQQ/SPY projected onto NQ/ES; stocks/ETFs directly); options on futures from Rithmic only if the account carries CME options data. No other project is a runtime dependency. |
| D04 semantics | Exchange aggressor side (CME tag 5797); unknown stays unknown and separate. Volume/delta bars close on the trade that reaches the threshold (never split); range bars open a new bar before a trade would exceed the configured high-minus-low cap (source/offline test verified; full gap/live acceptance remains in PROJECT); Renko reverses after two bricks; 70 % value area expanded from the POC; COT from when the high/low was first made; GEX per TTD-V2; Black-76 for options on futures. |
| D05 workspace | Dockview with pop-outs; Deepcharts-style templates bar, menus and skin; alerts are server-side rules with toast, sound and system notification. |
| D06 workload | No trade dropped end to end (contiguous trade indices; back-pressure → resnapshot, never truncation); bridge ≥ 1.2 M lines/s measured on Windows. 12 instruments / 6 charts / 3 windows is the live acceptance workload. |
| D07 retention | TTD-V2 model: 30 days, 50 GB cap, oldest days first, never today. |
| D08 calendars | Built-in session table (CME, CBOT, NYMEX, COMEX, EUREX) with DST from the OS time-zone database; optional RTH split per chart; roll warning at ≤ 8 days with exchange front-month lookup. |
| D09 journal | Local CSV import of Kevin's own executions only; no account connector. |
| D10 completeness | Tracked in [PROJECT.md, the master completion checklist](PROJECT.md). Proprietary-style studies are our implementations, never claimed vendor-equivalent. |

**QQQ→NQ / SPY→ES.** TTD-V2's projection: futures level = ETF strike × (futures quote last / ETF quote last). It replaces the earlier saved static ratio; the ratio is live (Rithmic futures last / Schwab ETF last) when both are fresh, otherwise from the chain's own quote, otherwise the last good ratio with its time. **Schwab login:** the desk renews the 30-minute access token automatically (Kevin approved, Oct 10); the 7-day browser login stays Kevin's step.

**October 14 delivery authorization/disposition:** Kevin explicitly released the hold to apply reviewed FIX12b with verified backups and rollback, preserving every scope item, with no commit/push or actual desk/provider start. Delivered65 reviewed files; six offline gates pass,267 desk tests; backup runtime/delivery/fix12b-20261014T200428Z/. The hold release is specific to that delivery, not subsequent patches, runtime/provider actions or a completion waiver. Native window-size persistence is deferred/open with manual workaround; no further operator test requested for this round. All master requirements and F15.05/E13 UNRESOLVED remain.

Decision records below this section are historical.

<a id="phidias-protocol-preparation"></a>
## Current Rithmic decision — port V2 Phidias data-only connection independently — October 9, 2026

**STATUS: PARTIAL.** User selected V2's Phidias R|Protocol path and explicitly excluded another Test/.NET conformance attempt. Preserve public System Rithmic Paper Trading, gateway rprotocol.rithmic.com:443 and actual capture app identity ttdv2_data_only/0.1.0 from verified V2 reference sources. Use its pinned async-rithmic1.6.2 and existing compatible cached packages, copied independently with hashes/licenses; no install/download or dependency on V2/V3. Do not read/copy credentials, import keyring or copy an environment/repository.

Construct guarded ticker/history plants only. Connection preparation sends no subscriptions/history/order/account requests. Disable SDK reconnect/resend/repeated requests for one clear diagnostic; preserve documented SDK TLS/discovery/login/heartbeat behavior and expose public stage/type evidence while suppressing sensitive SDK dumps. [Adaptations/command/review stop](RUNBOOK.md#phidias-protocol-preparation), [actual offline checks/limits](STATUS.md#phidias-protocol-preparation). Real credentials/provider run, networking/security changes, log sharing and communications remain separately gated. Leave unrelated work, archives/retired entrypoints and historical exceptions intact. Phidias success is not Test TradingSystem conformance approval; do not restart that work automatically.

<a id="rithmic-phase3-preparation"></a>
## Rithmic decision — prepare October6 connection-only observation — October 9, 2026

**STATUS: PARTIAL.** User corrected the objective: our `kehi:TradeDesk.RithmicBridge` TradingSystem observation is the first proposed Phase3 action. Supersedes SampleOrder contract/side/order-launch preparation and the upfront two-leg comparison; unchanged SampleOrder remains a separate preserved diagnostic. [Current preparation/verification](STATUS.md#rithmic-phase3-preparation), [exact proposal](RUNBOOK.md#rithmic-phase3-preparation).

Use the official13.7 SDK with exact supplied .NET Test/Orangeburg parameters and the SDK-documented optional-connect-point login signature. Omit MD/PnL/IH; do not subscribe, select accounts, list routes or invoke any order API. Wait for explicit session TradingSystem LoginComplete and then remain connected until user stops. No conformance approval inference or automated RAPI notification. Report disconnects/uncertainty; SDK may recover internally, but no wrapper retry, deadline, supervisor or protection change is justified by vendor instructions.

Minimal separate launcher inherits the terminal environment untouched, defaults to preview, verifies source/build/run-copy hashes and uses fresh EXE-CWD run directories. Hidden application-console credential input avoids processargv and PowerShell collection, while SDK/managed memory and raw log risks remain. No persistent credentials, environment inspection, free-text callback dump or raw log collection. Ctrl+C requests explicit logout/shutdown; successful local return is bounded cleanup evidence. Keep evidence private pending any separate sharing approval.

After execution approval, propose only current-network TS observation. If successful, stop diagnostics and leave the session running for user/vendor observation. If unsuccessful, preserve the stage/alerts and obtain approval before an otherwise-identical hotspot comparison. A VPN retaining the same egress makes independent external-path inference unavailable. No new provider test/security change/communication is authorized by preparation, and historical exceptions remain unresolved.

<a id="rithmic-baseline-phase2"></a>
## Rithmic decision — approved archive/retirement and separate offline baseline — October 9, 2026

**STATUS: PARTIAL.** User approved Phase2 only, with archive verification before retirement, preservation of unrelated work, exclusion of credential/.env/secret-bearing logs, no deletion/process stopping and unchanged official sample identity/source. [STATUS](STATUS.md#rithmic-baseline-phase2) owns actual implementation/checks/limits; [RUNBOOK](RUNBOOK.md#rithmic-baseline-phase2) owns exact paths, commands and rollback.

Archive small source/binaries/public configurations; retain recordings, large preservation archives, layouts, Schwab and shared analytics/history infrastructure in place. Do not treat Git or metadata-only evidence inventories as backups of excluded/ignored runtime data. Retire old launch/build entrypoints reversibly; preserve useful plugin/history source and all historical observations.

Separate vendor diagnosis from app conformance:official SampleOrder stays `SampleOrder.NET / 1.0.0.0`; our later conformance identity stays `kehi:TradeDesk.RithmicBridge / 0.1.0`. October6 prefix/Test-TS/leave-connected/notify instruction does not override October7 unchanged-sample request. October9 vendor network questions are not diagnosis or fault clearance. User-supplied exact excerpts are evidence; original Gmail messages were not independently retrieved here.

Use existing csc with explicit Framework4.7.2 references as a documented build adapter; preserve the official project unchanged and record each local build hash. Launcher inherits ordinary terminal environment and uses EXE CWD; no old allowlist/deadline/supervisor. It is usage-only at this stop. Future credentialed sample execution must disclose processargv and raw environment/session logs, first-account selection, one quantity1 DAY MARKET Test order per run, unbounded waits and incomplete interruption cleanup. No automatic retry or environment/security change.

The smallest proposed next comparison changes only network attachment (current network versus user-selected phone hotspot) using the same official sample on this PC, preserving VPN/firewall/certificate protections. Same failures across two paths would not exonerate local protection/OS, endpoint or provider. Every possible outcome and order/credential exposure is documented in RUNBOOK; neither the comparison nor launcher extension is approved. No provider session, order, outside communication, commit/push or plugin activation follows Phase2. Permanent S00/early Chrome exceptions remain unchanged.

<a id="responsive-workspace-decision"></a>
## Current decision — responsive defaults without saved-layout migration — October 9, 2026

**STATUS: PARTIAL.** Supersedes the previous width-only compact arrangement below. Apply layout choices ONLY on new/default workspaces or explicit Default arrangement. Stored Dockview trees take precedence; no resize handler invokes defaults, no migration or user-layout replacement. Keep the no-analysis legacy default unchanged.

For analysis workspaces: spacious dock width>=1480 AND height>=850 keeps chart/footprint above heatmap, with side ladder/MBO width>=420 and heatmap47% height. Otherwise width>=1120 uses full-height chart55% / analysis tabs45%; narrower dock height>=800 uses full-width chart48% above analysis tabs52%; smaller surfaces use tabs with primary. Duplicate views tab as before. These are default allocation choices, not minimum restrictions on freely movable/resizable panels. At1024 the ladder is full-width, avoiding a skinny column altogether.

Move Instrument into existing View settings since accepted source labels already identify instrument/contract. Keep Source/View/replay/quality/errors visible. Move repeated fixture replay header/raw values into existing pinned evidence and workspace note into diagnostics. Reduce control spacing without modifying calculations, projection, scale, tooltip reserve or history/window/storage ownership. Native disclosures keep every secondary control accessible.

[Evidence and remaining limits](STATUS.md#responsive-workspace-handoff). No providers, credentials, new dependencies, deletions, commits or pushes. Existing calculations/renderers, draggable/resizable panels, independent popouts/dynamic titles and storage/schema contracts are retained. Unrelated uncommitted work is preserved. Stop for review.

<a id="workspace-usability-decision"></a>
## Current decision — focused usability inside existing workspace contracts — October 9, 2026

**STATUS: PARTIAL.** Keep the existing Dockview/models/renderers/replay/storage contracts. Use native details/summary for secondary workspace tools, chart controls, replay rebuild, conventions, heatmap settings and verbose evidence. Keep source/instrument/view, replay/cutoff and data-quality/error status outside collapsed evidence. Retain the original reserved tooltip areas to avoid focus/hover layout flicker.

Default arrangement is explicit; saved docks take precedence. For analysis workspaces, desktop chart/footprint plus wide heatmap and side ladder; below1200px dock width, chart/ladder plus full-width footprint/heatmap tabs. Duplicate analysis views share appropriate tab groups. Legacy defaults without analysis retain their prior grouping. These dimensions are usability choices, not product limits; panels remain freely movable/resizable/poppable.

Main-owner updates derive dock/iframe/window labels from accepted dataset and current view; native popout title includes instrument, contract, view and stable panel-ID fragment. Multiple panels in one window aggregate context; a null/closing window is skipped. No title polling, schema migration, dependency or new ownership architecture.

175 guarded Node/type/build and50 bounded browser checks support this change, including a real pre-change v2 snapshot. [Evidence/remaining gates](STATUS.md#workspace-usability-handoff). No providers, credential access, new dependencies, commits or pushes. Rendering engines, calculations, model ownership, movable panels, independent windows, storage keys and v1/v2 saved-layout contracts are retained. Execution/removal linkage remains PAUSED / BACKLOG; live-data readiness/conformance is separate. Physical monitor placement and a full process restart were not independently tested in this run. Earlier S00 preservation and early S01 Chrome egress exceptions remain unresolved, never PASS.

Stop for review; no next analytical slice authorized.

<a id="workspace-integration-decision"></a>
## Current decision — normal offline workspace integration; linkage paused — October 9, 2026

**STATUS: PARTIAL.** Explicit user authorization permits the missing integration without another planning round. Existing Dockview/main-owner/ChartModel/history-store architecture is sufficient; no material replacement required. Reuse completed calculations and views; add only view choice/arrangement, generic instrument/source choice, shared fixture clock, independent windows and saved restore. Add optional v2 analysis panel/settings/windows fields, retain old contracts/storage keys/ownership lock and three-chart safeguard; analysis shares existing auxiliary slots without capacity expansion.

Normal start-workspace launcher builds with installed tools then serves the same loopback hub in an explicitly inert offline mode. The original direct hub/legacy index route remain available. Compose completed public examples into a separately pinned immutable fixture history; distinct qualified receipts do not establish market sequence or execution/removal linkage. Recorded OHLCV stays explicitly unsupported for book/order views. Sources/view context remain labelled synthetic/replay. Heatmap settings and hash-bound accepted cutoff follow saved panels; changed pin falls back to the existing first-availability convention rather than migrating historical bytes.

External panels restore docked; Reopen saved windows is the explicit user gesture. Capture actual accepted child geometry, retain intent before teardown, preserve named snapshots by suppressing outgoing autosaves. Chrome/OS may clamp placement; physical monitors remain a user gate. Saved snapshots are local to the same browser/profile/origin, not exports. Build skips dotenv, limits project discovery and retains output artifacts; no deletion/retention policy.

175 Node/223 guarded Python/111 fresh browser checks support this bounded delivery. [Evidence](docs/DASHBOARD_RESEARCH.md#workspace-integration-evidence); [review stop](STATUS.md#workspace-integration-handoff). Full launcher verified in test-owned mirror, not current shared runtime/session. No provider/credential activity.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma roadmap remains equities, futures, options and extensions: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 stay partial. Every proprietary study stays in inventory; independently validated equivalents are our implementations, with exact vendor equivalence unresolved and insufficient data/validation blocked. Real protocols/data/rights/licensing/calendars, queue priority/removal causes, broader DOM/profiles/studies, later non-time bars, P03/gamma, backtesting and journaling remain deferred; journaling implementation stays deferred. ES/NQ and fixture assets are examples. 12 instruments/6 charts/3 child windows is a later acceptance workload; the current three-chart safeguard is temporary.

Permanent exceptions, never PASS: original S00 shared-runtime preservation remains unverified (transient shared ownership-lock acquisition was proven); early S01 Chrome bootstrap/background-egress uncertainty remains unresolved. No retrospective investigation or runtime repair. RAPI corrected unredacted SampleOrder logs were user-sent October 8; response pending; 719145 is historical. No restart or conformance approval implied.

Execution/removal-linkage is PAUSED / BACKLOG; no next-slice implementation until user review/authorization. Changes uncommitted; no pushes.


<a id="mbo-implementation-decision"></a>
## Implemented decision — approved bounded synthetic MBO — October 9, 2026

**STATUS: PARTIAL.** Kevin approved the finalized synthetic identity/lifecycle proposal and exact15 files. Implemented conventions: instrument/stream/order tuple; complete declared fixture images; positive exact raw quantities; explicit add/full replace/remove with atomic target validation; observed-sequence high-watermark/image-only recovery; reset/new-stream retirement; availability cutoff distinct from event time; new observed-instance markers on images/re-add. MBP stays separate. Fixture sorting/markers establish neither queue priority nor exchange arrival; order disappearance establishes no removal cause. Known-zero empty image differs from blocked UNKNOWN. No Rithmic protocol compatibility/real coverage claim.

M01–M10 passed only within bounded fixture acceptance:172 Node/223 guarded Python, type/build,20 MBO+70 existing browser cases, independent goldens/conservation, checkpoint/base equality, process-exit/corruption evidence, current allowlist/mirror/sentinel preservation and exact demo. [Evidence](docs/DASHBOARD_RESEARCH.md#mbo-evidence); [review stop](STATUS.md#mbo-shipped-handoff). Power-loss/multiwriter/performance/physical-monitor/market rules/data/rights/licensing remain open. Differently pinned existing histories are preserved; migration requires separate approval.

Permanent exceptions, never PASS: the original S00 run's shared-runtime preservation remains unverified (transient shared ownership-lock acquisition was proven); early S01 Chrome bootstrap/background-egress uncertainty remains unresolved. Later guarded runs do not resolve either. No retrospective investigation or runtime repair. RAPI corrected unredacted SampleOrder logs were user-sent October 8; response pending; 719145 historical. No provider restart or conformance approval implied.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma scope remains equities, futures, options and extensions: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 remain partial. Real MBO/protocols/queue priority, supported execution/removal attribution, pull-stack/book-speed, wider DOM/profiles/studies, later non-time bars, P03 options/gamma, backtesting and journaling remain on the roadmap; journaling implementation is deferred. Independently validated equivalents are our implementations with purpose/inputs/calculation/validation/differences; exact vendor equivalence stays unresolved and insufficient data/validation stays blocked. Fixture classes and ES/NQ are examples, not scope limits. 12 instruments/6 charts/3 child windows is a later acceptance workload; the current three-chart safeguard is temporary.

Next proposed explicit fixture-authored execution/removal linkage must retain unknown/unlinked/contradictory evidence and be separately specified/approved; no ordinary removal-to-fill inference. No next slice, provider/credential/spending/new dependency/server/workspace-schema/trading/journaling/capacity/deletion/commit/push authorization. Existing uncommitted work preserved. Stop for review.


<a id="mbo-proposal-decision"></a>
## Heatmap acceptance and recommended MBO conventions — October 9

Kevin accepts the bounded heatmap on its recorded H01–H12 evidence; no historical exception or wider gate becomes passed. He requests proposal-only finalization of [synthetic MBO identity/lifecycle](docs/DASHBOARD_DESIGN.md#mbo-final-proposal), not implementation. Recommended choices are complete declared fixture universe, tuple instrument/stream/order identity, explicit positive-quantity add/full replace/remove, high-watermark/image-only gap recovery, stream retirement on reset, availability-only publication, separate MBP/MBO totals and display order without queue meaning. Exact future allowlist15 and M01–M10 require implementation approval. No market protocol or vendor formula claim.

Full non-trading Deepcharts Pro + DeepDOM + DeepGamma equities/futures/options/extensions roadmap remains intact: 95 behaviour checks, 39 study records, P01–P03. P02/F11/F12 stay partial. Queue priority, trade linkage/removal causes, pull-stack/book-speed, broader DOM/profiles/proprietary studies, later non-time bars, P03 options/gamma, production data/rights/licensing/calendar/session and performance/power-loss/physical-monitor acceptance remain deferred. Journaling remains in scope with implementation deferred. Independently validated equivalents remain our implementations with purpose/inputs/calculation/validation/differences; insufficient evidence stays blocked. ES/NQ/fixture classes and the 12 instruments/6 charts/3 windows workload are not product limits; current three-chart safeguard is temporary.

Proposal only: no implementation or test/browser/provider launch, credentials/shared runtime/lock access, new dependencies, spending, feed/session changes, trading, journal implementation, capacity expansion, automatic deletion or other cleanup, commits or pushes. S00 historical shared-runtime preservation exception and early S01 Chrome egress uncertainty remain unresolved, never passed; no investigation/repair. RAPI corrected unredacted SampleOrder logs user-sent October 8; response pending; 719145 historical. Stop for review.


<a id="p02-heatmap-implementation-decision"></a>
## Approved bounded P02 persistence heatmap implemented — October 9, 2026

**STATUS: PARTIAL.** Kevin explicitly approved the finalized proposal's exact 13-file allowlist and H01–H12, additionally requiring configurable widths/caps and explicit unequal price-range coverage. Implementation and bounded fixture verification shipped; stop for review. Earlier approval-pending proposal below remains dated history. No later slice is authorized.

- Quantity-duration remains exact raw-string/rational arithmetic. Availability, half-open time/price boundaries, fixed mean-intensity scale and missing/future distinction follow the final proposal. Unsafe values/settings fail visibly without rounding stored source.
- Add explicit per-image synthetic coverage metadata within the allowed manifest contract. Different spatial coverage requires Dobs versus Dfull: only whole-bin-covered duration K contributes to MeanKnown=Dfull/K. Price coarsening intersects coverage time; it never unions/sums known seconds, zero-fills unknown or invents a full mean from observed partial subtotal.
- Editable positive bucket seconds/price width/cap are per existing panel/instrument; preferences follow that main-owned model through popout redocking and reopen. No persisted workspace-schema change; named/reloaded models intentionally restore manifest defaults. Same configurations synchronize deterministically through the existing clock; independent panels may differ intentionally.
- Keep full-prefix reconstruction, no tile cache/store/new event protocol. A checkpoint's current book alone does not prove prior durations. Corruption blocks; explicit base reconstruction retains damaged derived/source evidence. No automatic deletion, migration or runtime repair.
- H01–H12 pass only within declared synthetic/calculation/browser/current-preservation boundaries. S00 original shared-runtime preservation exception and early S01 Chrome background-egress uncertainty remain explicitly unverified, never passed. No further retrospective investigation performed.
- All 95 behaviour checks/39 study records/P01–P03 remain on the multi-asset non-trading roadmap. P02/F11/F12 remain partial; MBO/queues/removal cause/trade linkage, broader DOM/studies and later bars/options/journaling/capacity/data-rights work are not completed by heatmap delivery. Proprietary equivalents stay labelled ours with independent validation and known differences; inadequate data/validation stays blocked.

[Current handoff/results/demo](STATUS.md#p02-heatmap-shipped-handoff), [implemented contract/next unapproved proposal](docs/DASHBOARD_DESIGN.md#p02-heatmap-shipped-design), [direct evidence](docs/DASHBOARD_RESEARCH.md#p02-heatmap-evidence). RAPI corrected unredacted SampleOrder logs were user-sent October8; response pending. No providers, credentials, feed/session changes, purchases, new dependencies, trading, journal implementation, capacity expansion, deletion, commits or pushes. No shared lock/runtime action.


<a id="p02-heatmap-recommendations"></a>
## October 9 — finalized P02 persistence conventions recommended; approval pending

Kevin asked to finalize the proposed P02 slice, **proposal only**. The following are recommendations for our implementation, not approved changes or vendor/exchange equivalence. [Design](docs/DASHBOARD_DESIGN.md#p02-heatmap-final-proposal) is authoritative for exact fields, files, worked example and acceptance H01–H12; older tentative follow-up text is superseded.

Recommend availability-based piecewise-constant observed depth, exact quantity·seconds D and mean D/covered seconds, explicit unknown intervals rather than stale carry or zero substitution, separate Bid/Ask cells, half-open UTC time/exact floor-price boundaries, fixed 16-band mean-quantity scale with default cap 10 per instrument. Price/capture coverage is newly and explicitly declared synthetic; without it, absent levels/coverage cannot be passed as zero and the heatmap blocks. Partial cells remain hatched even if their observed mean is large. Future/unelapsed time is distinct. No auto-scale/future lookahead, cross-instrument unit pooling or order/removal-cause inference.

Late absolute updates/higher images replace forward from availability; prior receipt intervals remain unchanged, gaps unfilled. Retrospective receipt corrections remain unsupported. Rebuild entire ordered event prefix; current book checkpoints cannot supply earlier durations and no tile-checkpoint cache is proposed. Existing durable source and schema pins remain immutable. Formula/configuration version belongs in optional strict heatmapConventions, with fraction output when a mean cannot be expressed as a terminating decimal; stored raw inputs never rounded.

Four new files/four targeted existing code/test files/five documents are the exact proposed allowlist. Book/history reducers, clock/store/hub/model/layout schema, providers and package files are excluded. Test-owned descendant guards/startup browser restrictions and independent calculation/browser gates are mandatory after implementation approval. This turn did not run them or create heatmap code.

Full deferred roadmap/95 checks/39 study records remain intact. Historical S00 preservation and early Chrome-egress exceptions never become passed. No runtime repair, provider activity, credentials, purchases, installation, deletion, commits or pushes authorized. S03 review remains pending; RAPI corrected unredacted SampleOrder logs user-sent October 8, response pending.


<a id="s03-accepted-boundary"></a>
## October 8 — S02 accepted; bounded S03/P02 first slice authorized and delivered

Kevin accepted S02 and approved its documented S03/P02 proposal and exact file allowlist. Pre-edit worktree review found no conflict. Four new files, six targeted existing source/test/runner files and five planning documents cover delivery. Other uncommitted work is retained; no provider/server/store/engine/package/instruction edits.

Our synthetic MBP contract: authoritative image supplies exact positive raw levels; update supplies absolute nonnegative quantity by exact numeric price/side; zero removes, without inferred cause. Price lexical aliases identify the same numeric level; duplicate numeric levels in an image/update batch are rejected. Bid/ask sides are stated, not trade aggressor classifications. Updates must follow the accepted sequence by exactly one within an instrument/stream. Gap/reset/discontinuity/stale image/conflicting event identity blocks current projection; retained stale levels are evidence only. Conflicts involving a book invalidate affected original/incoming instruments, even if the colliding event is a quote. Only an authoritative image with a higher sequence in the same stream, or explicitly new stream, recovers. These are fixture choices, not vendor/exchange semantics.

Receipt availability gates application; event time remains lineage and is not retroactively projected before availability. Latest snapshots remain separate. Exact decimal/rational keys/order/totals retain raw strings; no tick snapping, inferred missing depth, orders, cancel/execution cause, or crossed-book market rule. Valid empty images/zero totals differ visibly from blocked/unknown totals.

Reuse existing clock, immutable journals and guarded source mirror. --p02 materializes only the test-owned fixed hub fixture input, with recorded original/materialized hashes. Extended schema descriptor is pinned; differently pinned immutable history is refused, not migrated silently. No automatic repair/deletion. [STATUS](STATUS.md#s03-handoff) records actual tests/delivery. S00 historical preservation and early Chrome-egress exceptions never become passed. Performance, power-loss, physical monitors and real-market/rights gates remain open. Stop before any [proposed follow-up](docs/DASHBOARD_DESIGN.md#s03-shipped-design).


<a id="s02-accepted-boundary"></a>
## October 8 — functional S01 accepted with exceptions; bounded S02/P01 authorized and delivered

Kevin accepted S01 based on documented fixture evidence, retaining the early Chrome background-egress uncertainty and permanent S00 original shared-runtime preservation exception. **Neither is a passed preservation claim.** Performance, power-loss and physical-monitor gates remain open; no retrospective repair/investigation was authorized or performed.

Kevin approved six new S02 files, six targeted existing files and the five existing planning documents. Pre-edit inspection found no scope conflict. The unchanged opt-in hub's fixed fixture input is populated with the approved P01 pack **only in the test-owned mirror**, recorded with original/materialized hashes; repository history-s01.json and shared/runtime histories remain untouched. No server/engine/package/shell/schema/provider edits or installation.

Local fixture conventions: UTC integer seconds and [start,end) bars; order by current event time then original receipt sequence; identity (instrumentId, executionId); strictly higher full-image revisions replace price/size/stated side and may relocate event time. Corrections apply at availableAt, never retroactively before availability. New execution kinds remain separate from legacy trade, snapshot and bar kinds. Exact half-open floor price bins use declared fixture width/origin, not inferred exchange ticks. Positive sizes only; unknown remains unknown; known delta is buy minus sell, while total delta is unknown if any quantity is unclassified. Zero/cancel/reversal semantics are unsupported and rejected, not silently manufactured.

The inspector/prototype exposes exact raw lineage and observed-quantity conservation while marking session coverage/finality unknown. Legacy candle-only controls are visibly disabled in this prototype and return on legacy source selection. No broader footprint/non-time-bar/proprietary acceptance follows. [STATUS](STATUS.md#s02-handoff) records 144 Node/223 guarded Python passes, type/build, 17 P01 plus 15 S01/legacy browser checks and remaining gates. S02 is uncommitted and stopped for review; S03/P02 is only a proposal. RAPI response remains pending after corrected logs sent October 8.


<a id="s01-accepted-boundary"></a>
## October 8 — S00 exception accepted; bounded S01 implementation authorized and delivered

Kevin explicitly accepted functional S00 with the permanent historical preservation exception. **Historical shared runtime/ownership preservation remains PARTIAL and never passed.** No repair or further retrospective investigation without relevant new evidence. This resolves functional S00 closure; it does not manufacture evidence about its first Python run.

Kevin then approved S01 within the [documented exact allowlist](docs/DASHBOARD_DESIGN.md#s01-bounded-proposal). Pre-edit scope review found no concrete conflict: shared ownership lives in the existing model module, panel controls use the approved panel file, and new tests/runner fit listed paths. Workspace shell/schema, engines/providers, package files, AGENTS/RUNBOOK and all other source remain outside edits.

Implemented local conventions: UTC integer seconds; monotonic receipt sequence/availability; original event time distinct from correction availability; exact decimal-string payloads; full-image bar revisions target a stable instrument/bar ID. Duplicate identical IDs have no repeated state effect, conflicting IDs/revisions remain explicit, latest snapshots do not become trades, and resets preserve ordered history. These are **our fixture/history contract**, not verified exchange rules.

Fixture storage uses exclusive immutable journal/commit publication and retained staging/orphan evidence; derived checkpoints bind manifest, source prefix and state hashes. Corrupt source blocks. Damaged checkpoints are retained and require explicit from-beginning replay; no silent repair, discard or deletion. Main workspace models retain the shared clock across views; the last model disposes it. Future capacity and real market semantics remain separate gates.

[STATUS](STATUS.md#s01-handoff) records131 Node/223 guarded Python passes, build/typecheck,15 fresh browser checks, the tested visible demo and remaining limits. S01 is delivered uncommitted for review; S02 remains unapproved. Existing feed/spending/personal-use eligibility, proprietary equivalence and deferred journal decisions remain unchanged. RAPI response pending after corrected logs sent October 8.

<a id="s00-closeout-decision"></a>
## October 8 — S00 preservation exception requires disposition

**STATUS: PARTIAL.** Read-only reconstruction proves the first Python attempt's child acquired the shared Rithmic OS lock. Parent-only audit hooks did not isolate subprocesses; the original parent also lacked SQLite/directory coverage. No original before-image or OS IO trace establishes unchanged shared runtime/ownership state. Current lock bytes/timestamps and successful isolated reruns cannot resolve that historical preservation requirement. [Evidence](docs/DASHBOARD_RESEARCH.md#s00-first-python-investigation), [gates](STATUS.md#s00-closeout-review).

Recommended bounded decision, **not yet accepted**: accept S00's functional delivery and corrected future acceptance boundary with a permanent first-attempt preservation exception; keep historical A08 PARTIAL in the record and authorize no runtime repair. A transient shared-lock acquisition is established, while persistent damage is not established. Removing/recreating locks or modifying provider/recorder state would not reconstruct evidence and is outside S00.

Alternative: leave S00 closure pending if exact preservation proof is mandatory. Only a pre-existing before-image or independent IO/ownership trace could add relevant historical evidence; none was available in this review. Locating/using additional external evidence or any runtime recovery needs separately bounded approval. No hypothetical damage is silently repaired.

This review authorizes only the S00 harness/test strengthening within the existing allowlist. The [S01 proposal](docs/DASHBOARD_DESIGN.md#s01-bounded-proposal) remains unapproved. Existing planning defaults and full proprietary inventory policy remain unchanged; corrected SampleOrder logs sent October8, response pending.

<a id="s00-approval"></a>
## October 8 — bounded S00 implementation approved and delivered for review

Kevin explicitly approved [the S00 file allowlist and A01–A08](docs/DASHBOARD_DESIGN.md#s00-implementation-proposal), including offline implementation/regression and actual browser testing with installed dependencies only. This supersedes earlier S00 “unapproved” wording below, without approving the overall roadmap or other defaults.

Implementation keeps raw numbers/coordinates unchanged and blocks unsafe rendering visibly. Field evidence, dated observations, synthetic fixtures and unknowns remain distinct; bounded calendar examples do not assert full exchange coverage. Generic installed alias resolution avoids representative-symbol code limits. Existing functionality and three-chart safeguard remain; twelve/six/three workload is not a product limit. Tests use isolated hub assets/runtime/browser storage plus confined Node and mirrored guarded Python, with the excluded initial Python isolation gap documented in [STATUS](STATUS.md#s00-offline-outcome).

No spending/new dependencies/providers/credentials/feed changes/deletion policy/commit/push. All proprietary study IDs and their “our implementation / equivalence unresolved / blocked if insufficient” policy remain intact. Journaling is retained but deferred. Corrected SampleOrder logs sent October8; RAPI response pending. S00 is stopped for user review; S01 and P01–P03 implementation remain unapproved.

<a id="oct8-selected-defaults"></a>
## October 8 selected defaults - accepted planning constraints, S00 unapproved

Kevin explicitly selects:
- Existing feeds/integrations; no new data spending before specific options/costs and separate approval. This grants no restart/provider/data acquisition authority.
- Intended personal use; contractual nonprofessional/other eligibility, retained history and analytics rights remain to verify.
- Twelve instruments, six charts, three child windows as the **initial acceptance workload**, never instrument/class/window product limits or measured capacity.
- Journaling retained in scope, implementation deferred; no account/file/history/import access authorized.

These settle the three earlier input bundles for this review. No budget ceiling is needed to propose zero-spend S00. Other formulas/architecture/defaults remain proposed where not separately accepted. [S00 concrete proposal](docs/DASHBOARD_DESIGN.md#s00-implementation-proposal) owns exact files, tests, dependencies/exclusions; this request authorizes documentation preparation, **not implementation**. Do not reopen the overall planning exercise.

User-reported [current RAPI stop](STATUS.md#oct8-rapi-stop): corrected unredacted SampleOrder log sent October8, awaiting response. This historical user transmission is not renewed agent sharing, log inspection, Test/order execution or provider restart authority. Preserve all existing work and prior approvals/evidence; older contradictory pending steps are historical.

<a id="engineering-recommendations"></a>
## October7 engineering recommendations - proposed defaults, not approvals

The user requests recommended engineering choices and trade-offs, rather than a long technical questionnaire. [The design recommendation record](docs/DASHBOARD_DESIGN.md#engineering-defaults) owns these choices without duplicating calculations/workflows here. D01 equivalence is accepted under the policy below. D02-D10 now have recommended defaults and acceptance gates; their earlier question wording remains the initial planning snapshot, not a request to answer every technical detail.

Approved decisions remain full non-trading multi-asset scope, independently validated clearly labelled equivalents, preservation and existing bounded Dockview/workspace policies. Newly recommended architecture, conventions, workloads, market acceptance set and build slices are **PROPOSED**. A recommendation, synthetic proof plan or accepted scope does not authorize code, new tools/dependencies, provider activity or deletion. External data/rights/conformance and incomplete study validation remain **BLOCKED**.

Only three input bundles materially need Kevin: (1) monthly/one-time data budget and intended private/professional/distribution use for licensing; (2) major workspace usage assumptions if the proposed six-chart/three-child-window/twelve-symbol acceptance load is substantially different from his normal desk; (3) whether journal imports should be prioritized and, if so, which format/source he explicitly authorizes. Technical defaults otherwise have a concrete recommended starting point. No import source is presumed approved. Implementation approval remains a separate final gate after this planning review. [Current STATUS](STATUS.md#engineering-planning-review) owns checks and stopping point.

<a id="proprietary-equivalents"></a>
## October7 accepted proprietary-study equivalence policy - planning only

Kevin's direct instruction in this repo-scoped chat: keep **every proprietary study** in the feature inventory. Independently validated equivalents are acceptable, with exact vendor equivalence unresolved. For **each proposed equivalent**, document its purpose, inputs, calculation, validation criteria and known differences. Label it clearly as **our implementation** and never claim exact Deepcharts equivalence. Insufficient data or validation means **blocked**, never complete. An unspecified calculation also blocks a reviewable equivalent specification.

This settles the equivalence acceptance policy. It does not select formulas, establish data rights, validate any model, authorize implementation/proofs, or permit new provider activity. [Retained-study register](docs/DASHBOARD_DESIGN.md#proprietary-study-register) keeps named targets and blockers; [remaining decisions](docs/DASHBOARD_DESIGN.md#multiasset-open-decisions) cover per-study semantics, data, workload and workflow. Full multi-asset non-trading scope and [RAPI stop point](STATUS.md#oct7-continuity) remain in force. Preserve all uncommitted work; no commit/push or restart.

<a id="multiasset-planning"></a>
## October7 accepted scope and authorized planning decision

Parent conveys Kevin's accepted full multi-asset non-trading analytical scope and request to iron out details before project-chat guidance. [PROJECT scope](PROJECT.md#multiasset-scope) owns destination/exclusions. This authorizes a reviewable matrix/architecture/acceptance roadmap in existing Markdown only. [F06-F19](docs/DASHBOARD_DESIGN.md#multiasset-plan) and P01-P03 are proposed, not implementation approvals; F01-F05/UI/B IDs preserved. No fixed ES/NQ ceiling, silent feature-family downgrade or promise of undocumented formula equivalence. Keep Dockview as the proposed foundation; all new renderer/data/subscription/calendar/preset choices need review and separately approved bounded work. No implementation/dependency/purchase/provider/credential/log/commit/push/deletion authority follows. Independently review the plan, settle open data/model/workload decisions, then request explicit implementation-slice authorization.

## Latest documentation reconciliation decision - October 7, 2026

Kevin approved reconciliation of existing Markdown after the read-only continuity audit. Preserve historical evidence with superseded labels and preserve all uncommitted implementation. No code/dependency/provider/credential/log access/capture/upload/restart/commit/push/deletion authority follows. [STATUS latest continuity](STATUS.md#oct7-continuity) owns current gates; [provider evidence](docs/PROVIDER_ADAPTERS.md#oct7-diagnostic-evidence) owns the corrected findings and correspondence. Historical reconciliation gate: preparation then awaited approval. Kevin subsequently approved local preparation and second review; consult STATUS. Kevin personally sent the correction with an attachment October7 16:11:44UTC; provider response pending. Further agent transmission remains unauthorized.

> Historical record through October6; superseded for current actions by [latest continuity](STATUS.md#oct7-continuity). Earlier pending capture/review/reply wording and commands preserve their dated context and confer no new authorization.

# October6 conformance preparation decision

Approved startup-policy correction at22:30 UTC: permit .NET SDK internal recovery of pre-login TS ConnectionBroken until an absolute15-second deadline, one constructor/login, no reset/restart. Reject late/wrong completion and retain terminal auth/owner/Stop/post-login break/Closed/QuietHeartbeat behavior. Earlier “no local fix/vendor-only” judgment was overstrong; recovery success/underlying transport cause remain unproven. New capture/provider execution is not included. [Current evidence/review gate](STATUS.md#rithmic-conformance-preparation).

Apply the explicitly requested `kehi:` prefix to the actual bridge identity and offline disclosure. Preserve desk MD/IH-only login, standalone probe identity, recorder caps and stopped state. User clarified Test is explicitly requested; official SDK/Test parameters establish TS `login_agent_opc`. Prepare a separate TS-authentication-only idle session with no order/account API calls, subscriptions or recording; finite foreground lifetime and operator stop, no reconnect. Live credential transmission remains user handoff after review/authorization. [Evidence and remaining gates](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-preparation).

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
