# Product direction and documentation reconciliation — October 26, 2026

Branch `docs/deepcharts-parity-2026-10-26` (PR #88; docs only). Prepared in the research worktree from `main`
**4439267** (PR #87; `main` had not moved since the branch was cut, so there was nothing to reconcile from concurrent
sessions). Read-only regarding the application code, runtime, data, configuration, market-data connections and the live
desk: nothing was built, tested, installed, restarted or started, and no commercial product was purchased, installed,
launched or inspected; REA was not executed. **Status: approved in principle by Kevin on October 26 with three adjustments (revision 2 below); authoritative at the
merge of PR #88 under the [operating policy](../../AGENTS.md#operating-policy).**

## 1. The revised product vision, and what it means for engineering

**Vision (Kevin, October 26).** TradeDesk is Kevin's own advanced, local, multi-market trading analysis platform. It
incorporates the best capabilities and ideas of DeepChart Pro, DeepDOM, DeepGamma and other leading platforms through
TradeDesk's own transparent implementations, calculations, workflows and ideas. Those products are references and
inspiration, not a product to clone. Analysis only. An evolution of the existing project, not a restart.

**What changes in practice (clarifications of intent that were already mostly in force):**

- *The success metric.* A row is done when its intended functionality works in the actual TradeDesk UI, its calculation is
  independently validated against TradeDesk's own definition, its data limits are understood and it is reliable in the
  integrated desk. That is exactly the existing acceptance rule (checks PASS on the desk on a current build, look reviewed
  independently). Equivalence to a vendor product is a separate concept and is never the bar. The October 26 parity
  assessment's four classes stay as research; "comparable but materially different" is a documented difference to weigh,
  not a defect.
- *Public-information-first, zero-purchase-first.* Methods come from public research, exchange and market-data
  documentation, documented methodologies, suitably licensed open source and our own models. No DeepCharts purchase,
  installation, launch or reverse engineering is part of the plan; a commercial reference would be bought only to settle
  a specific, important uncertainty that public research and testing cannot. Missing *data* (the 13 licensed CBOE items,
  participant identity, order linkage) is recorded apart from missing *software*.
- *Three outcomes, one plan.* Foundation (V1) first; after it, Capabilities (the remaining rows, then improvements by
  analytical benefit on the current architecture) and Differentiation (custom GEX analytics and embedded AI) together by
  analytical value, dependencies and practical importance. The outcomes order the existing
  220 rows; they add, remove or relabel none. The approved V1 work continues on its waves; no second implementation branch.
- *Differentiation is protected now.* Custom GEX models and embedded AI are essential objectives of the original vision.
  PROJECT now names the extension points they rely on (the gamma method constant and service with the options rules, the hub's read-only
  routes, recorder/replay, the study library and Pattern Builder inputs, the runtime tool API with its sandbox and
  budgets) and the requirements every change must respect from now on: read-only data access through the hub's
  contracts, no order/account/credential path, local-first (a model call that leaves the PC is Kevin's spending and
  privacy decision), explainability (an AI finding names the studies, values, instruments and times it used; an own GEX
  value names its inputs and method version), replay determinism, resource budgets, no invented data. Their milestones
  G1–G3 / A1–A3 are committed (decision 1 in §5, decided October 26); when each one's acceptance contract is approved, Kevin
  decides how its rows are counted.

**What does not change:** the 220 rows and their accepted evidence (154 accepted; 66 open = 56 BUILT, 9 PARTIAL,
1 UNRESOLVED), the licensed-data appendix outside Complete, D02–D10, the October 21 direction to build the full Complete
scope, the October 25 operating policy and merge gate, every safety and execution boundary, and the existing checks and
harness (no new testing cycle is invented).

## 2. Development sequence (reusing what exists)

| Outcome | Work | Reuses | Gate / done |
|---|---|---|---|
| **1. Foundation** | V1 waves as in [STATUS](../../STATUS.md#v1-waves): Wave 1 test-system and stability fixes (offline, CI, installed after close); Wave 2 live V1 acceptance during RTH (endurance review first, platform-live, live DOM / tape, live budgets, Rithmic history, ZN DOM, restart with R\|Trader Pro connected, ESH7 recording); Wave 3 closeout and Kevin's two physical items. | everything built; the harness (`scripts/acceptance`), the recordings, the scheduled-task procedure | [V1 milestone](../../PROJECT.md#v1-milestone): every V1 row PASS on the current build or a named defect with a fix PR; no defect that breaks real use. Declared with an evidence table. |
| **2. Capabilities** | (a) The remaining rows in the October 11 group order: Schwab / gamma group 2 (22 rows, market hours), journal with Kevin's CSV, accessibility, the live and own-definition items, recordings and calendar items, looks residuals, PARTIAL closeouts, catalog closeout. (b) Then improvements chosen by analytical benefit, dependencies, reliability and effort, with the [reference research](../research/deepcharts-parity-2026-10-26/README.md) as one input: candidates are the documented variants in [comparison §0](../research/deepcharts-parity-2026-10-26/comparison.md) (weigh each on benefit, not on parity), the buildable missing items (second-symbol overlay; DOM biggest-order mode; alert sounds; starter templates), and usability items from the looks reviews. Each candidate enters the plan as a PROJECT row only by Kevin's recorded decision; improve an existing feature before adding a duplicate. | the study library and own-definition path (DEFINITIONS → version → hand-worked test → `ST-*` / look), the options rules, the acceptance harness and looks review | existing per-row acceptance; wave desk check (≤ 10 items); modified Gate A per PR |
| **3. Differentiation** | Milestones **committed by Kevin on October 26** as future product milestones (tracked in [PROJECT](../../PROJECT.md#differentiation-milestones); outside the 220-row count until each acceptance contract is approved, when Kevin decides how its rows are counted; not authorization to implement): **G1** own GEX model framework — a second named method beside `cumulative_strike_gex_proxy_v1` with its definition, version, hand-worked values, as-of replay and a chart / profile view; **G2** market relationships and levels (ETF↔futures projection already exists; add cross-expiry, cross-instrument and time-of-day relationships with their definitions); **G3** flow analysis on data the feeds supply (chain deltas minute to minute, open-interest changes, expected-move realisation) — classified flow stays in the appendix until data exists; **A1** embedded-AI read path: a read-only "desk context" contract over the hub (instruments, bars, study values, levels, alerts, replay position) with provenance, usable by a local or remote model only by Kevin's decision; **A2** an assistant panel installed through the runtime tool API that explains a chart's current signals from that contract, with every statement citing its inputs; **A3** replay-deterministic evaluation of AI findings on recordings (same recording + model version → same output), judged like any study. | `src/core/gex.mjs` (method constant), `server/desk/gex.mjs` (service, captures, `heatmapFor`), `src/core/gex-heatmap.mjs`, OPTIONS rules, chain capture store (F14.13), EM calibration, tool API 1/2 with sandbox and budgets, study modules, Pattern Builder inputs, alerts, recorder / replay, acceptance hook | the same contract as every study: definition, version, independent expected values, desk check, look review; plus the protected requirements in [PROJECT](../../PROJECT.md#product-outcomes) |

Order between 2(b) and 3 (Kevin, October 26): after V1 they are prioritized together by analytical value, dependencies
and practical importance; G1–G3 / A1–A3 are not postponed automatically until every remaining row and vendor-inspired
improvement is complete, and none of them is optional. The architecture work for 3 costs nothing now beyond respecting
the protected requirements in every change; implementation of a milestone starts only after Kevin approves its
acceptance contract.

## 3. Documentation change set (what changed and why)

All edits are in place in current sections; no new pointer layer; no row state, count, group or gate changed. The table
describes **revision 1** (729f75f–af883f1); where the "Revision 2" paragraph after it says otherwise (the v16 wording, the
desk build and endurance facts in STATUS, the open-decisions count), revision 2 is current.

| File | Change | Why |
|---|---|---|
| [PROJECT.md](../../PROJECT.md) | Date → October 26. The former destination sentence ("covering Deepcharts Pro + DeepDOM + DeepGamma Institutional-style functionality") replaced by the **Product vision** paragraph (anchor `product-vision`), keeping the v16 visual reference and the never-claim-equivalence rule and adding public-information-first. New **Product outcomes** subsection (anchor `product-outcomes`): the three outcomes with where each is tracked, the long-term capability list as approved objectives, the extension points outcome 3 relies on (verified against source and docs) and the protected requirements. Contents entry. "Product and visual direction" default reworded. Scope conflict 3 notes the confirmed 14 + 5 mapping, approval pending, and that parity is not the metric. "Outcome order" paragraph under the V1 milestone. Document-ownership table gains AGENTS.md (execution policy), docs/research/ and docs/handoff/ rows and sharper STATUS / DECISIONS wording. | Make the vision explicit in the authoritative scope file; distinguish vendor references from our objectives; represent the outcomes without touching rows; name GEX / AI as essential objectives with their architectural requirements; settle which file owns what. |
| [AGENTS.md](../../AGENTS.md) | Heading date → October 26. New **Product direction** paragraph at the top of the current instructions. "Order of work" bullet refers to the three outcomes and says a vendor difference becomes work only as a Kevin-approved row. Everything else (operating policy, merge gate, worktree, CI, desk and live-run rules, escalation, standing rules) unchanged. | Claude's execution priorities refer to the clarified objectives; autonomy and approval boundaries preserved. |
| [CLAUDE.md](../../CLAUDE.md) | Heading date → October 26. The target sentence now names TradeDesk's own platform with the vendors as references and links the vision / outcomes; a new session starts with STATUS and uses the session handoff for procedures. `@AGENTS.md` import kept (verified present). Still ten lines. | New sessions receive the vision and the authoritative references; the file stays an entry point. |
| [STATUS.md](../../STATUS.md) | Heading date → October 26. Goal paragraph: the outcomes order, the vision link, `main` = 4439267 (PR #87) vs the desk's last recorded installed build 535632c (not re-checked), the handoff's next steps marked historical. Desk-running line dated to its last check. The Monday endurance item records what is verifiable (sample log 08:13–15:07 CT; no judged report at 16:20 CT; review is the first Wave 2 item). Needs-Kevin: one product-direction bullet carrying the approval and the eight open decisions (catalog mapping, zero-purchase-first and F03 folded into it); the Monday window bullet made generic. Development-log bullet for this branch extended with the reconciliation. | Reconcile progress and blockers with the verified GitHub state without inventing live-machine status; replace stale session instructions. |
| [DECISIONS.md](../../DECISIONS.md) | Heading → "Current decisions — October 26, 2026" (anchor kept). New **Product direction** record (anchor `oct26-product-direction`): the vision, zero-purchase-first, equivalence, completion, order, what is superseded and what is not, the open decisions. The October 10 "Product" paragraph reworded in place (dated), the rest of the section and all history untouched. | Record the decision and its provenance; name superseded assumptions explicitly; keep safety, licensing, market-data and execution boundaries. |
| [docs/handoff/2026-10-25-session-handoff.md](2026-10-25-session-handoff.md) | A dated note after the intro: state / next steps / scheduled work are historical, procedures current, the standing "without asking" bullet superseded by the operating policy, the product direction linked. Body unchanged. | CLAUDE.md sends new sessions here; it must not carry a conflicting standing rule or stale next steps. |
| [docs/DASHBOARD_RESEARCH.md](../DASHBOARD_RESEARCH.md) | One sentence on how to read the October 26 research under the product direction. | The research index must not read as a parity target. |
| [docs/handoff/2026-10-26-deepcharts-parity-assessment.md](2026-10-26-deepcharts-parity-assessment.md) | A "how to read this" paragraph after the revision note; §8 closes with the analytical-benefit rule and that the observation step is optional. Research content unchanged. | Preserve the research; correct its interpretation; no competing specification. |
| [docs/research/deepcharts-parity-2026-10-26/README.md](../research/deepcharts-parity-2026-10-26/README.md) | One sentence: reference inventory, verdicts are research, rows only by Kevin's decision. | Same. |
| RUNBOOK.md, docs/LIVE_PROTOCOL.md, docs/ACCEPTANCE.md, docs/DEFINITIONS.md, docs/OPTIONS.md, docs/TOOLS.md | **Unchanged.** Checked for direction statements: none conflict (operational and definitional content only). | — |
| New: this report; [2026-10-26-chatgpt-sync-handoff.md](2026-10-26-chatgpt-sync-handoff.md) | The deliverables Kevin asked for. | — |

Not changed, deliberately: PROJECT rows, states, counts, groups, the appendix, ACCEPTANCE, DEFINITIONS, the V1 waves,
the CI workflow, `tests/known-failures.json`.

**Revision 2 (Kevin's three adjustments, October 26):** PROJECT — the Differentiation milestones table G1–G3 / A1–A3
(committed, outside the 220 count, no implementation yet), the outcome order after V1, the v16 wording in the vision and
the defaults row, the vision clause now "approved in principle"; AGENTS — direction paragraph and Order of work; DECISIONS
— the adjustments bullet, the order, the open-decisions list, the v16 wording; STATUS — the 66 open rows described as
56 / 9 / 1 (never "all built"), the verified October 26 desk state (memory exhaustion, unexpected shutdown, recording
gaps, installs) with reported and verified state distinguished, the endurance result, Wave 1 items, Kevin's Codex
decision; the sync handoff and this report. No requirement or appendix row changed; the accepted count stays 154.

## 4. Consistency audit

Method: `grep` over the active documents (CLAUDE, AGENTS, PROJECT, STATUS current section, DECISIONS current section,
RUNBOOK current section, the research index and assessment) for "modelled on", "covering Deepcharts", "parity",
"equivalen", "clone", "replicat"; anchor check of every new `#…` link by searching the target text; the CI link checker
(`node scripts/ci/check-doc-links.mjs <base>`); every `|` table line of PROJECT diffed old against new (only the new
outcomes table, the "Futures sources" built-capabilities note, the "Product and visual direction" default and the
ownership rows differ; no requirement row, no appendix row); the `**Accepted on the desk October` note count in PROJECT unchanged (154).

| # | Check | Result |
|---|---|---|
| 1 | No active document describes exact Deepcharts replication as the ultimate objective | **Pass.** The two sentences that did (DECISIONS October 10 "modelled on"; PROJECT "covering … functionality") are reworded in place and listed as superseded. The parity assessment's "functional equivalence … goal" sentence is kept as the history of that revision and immediately followed by the October 26 reading. |
| 2 | No active document contradicts the independent-product vision | **Pass**, with one note: PROJECT rows and the appendix still link vendor articles as the origin of each idea; the vision paragraph now says those links give provenance, not the target. The October 7 equivalence policy ("independently validated equivalents … never claim exact equivalence") is consistent and kept. |
| 3 | No existing requirement or accepted result silently removed | **Pass.** No requirement-row line changed (F06–F19, E01–E39, the inventories, the additional capabilities and the 18 appendix rows are identical line for line; the only table lines that differ are the new outcomes table, the "Futures sources" built-capabilities note, the "Product and visual direction" default and the ownership rows); accepted-note count in PROJECT unchanged (154); STATUS counts unchanged (154 / 66 = 56 / 9 / 1). |
| 4 | Operating policy and merge gates intact | **Pass.** The AGENTS diff is the heading date, the new product-direction paragraph, and in the "Order of work" bullet a replaced first sentence plus one clause added to an existing sentence; every other bullet, the merge gate, the high-risk rule, the desk and live-run rules, escalation and reports are byte-identical. CI workflow and known-failures untouched. |
| 5 | V1 stability work remains the immediate priority | **Pass.** PROJECT V1 milestone unchanged; "Outcome order" says V1 stays first; AGENTS order of work starts with V1; STATUS waves unchanged. |
| 6 | GEX and embedded AI explicitly represented as essential future objectives | **Pass.** PROJECT product outcomes (outcome 3, long-term list, extension points, protected requirements); DECISIONS product direction; AGENTS product direction; CLAUDE target sentence; this report §2 milestones. Their milestones are committed (decision 1, §5); rows follow each approved acceptance contract. |
| 7 | Links, imports and entry points resolve | **Pass** by the CI docs job locally (relative file links) and by text search for every new anchor (`product-vision`, `product-outcomes`, `oct26-product-direction`, `v1-waves`, `operating-policy`, `v1-milestone`, `ordered-remaining-work-plan`). `@AGENTS.md` in CLAUDE.md present. The result of the run is in the PR. |
| 8 | Historical plans identifiable as history | **Pass.** DECISIONS: "Decision records below this section are historical" kept; the October 10 paragraph is dated. PROJECT: the October 15 procedure and October 17 gate paragraphs already say "kept as history". The October 25 session handoff now carries a dated historical note. Older handoffs (October 16 gap analysis, October 22 remaining-rows plan) are dated reports, not pointed at as current by any active document. STATUS keeps "Older dated sections follow it." |
| 9 | Documents agree on ownership | **Pass.** PROJECT's ownership table now lists: PROJECT = vision, outcomes, scope, states, completion; STATUS = progress, blockers, next action, log; DECISIONS = dated decisions incl. direction; AGENTS (entry CLAUDE) = execution policy; RUNBOOK = operations; DASHBOARD_DESIGN / LIVE_PROTOCOL = architecture and contracts; DASHBOARD_RESEARCH + docs/research = research; docs/handoff = dated reports. CLAUDE and AGENTS point at the same files. |

**Residual inconsistencies found and left (with reason):**

- STATUS's current section still carries October 25 live-check narrative ("Sunday live checks", "desk was running")
  because it is the last verified desk state; it is dated now rather than refreshed, since this session did not touch
  the desk.
- `docs/handoff/2026-10-16-deepcharts-gap-analysis.md` and `2026-10-22-remaining-rows-plan.md` use older plan wording;
  they are dated handoffs, no active document links them as the plan, so they are left as evidence.
- PROJECT's October 15 / 17 historical paragraphs inside the ordered plan are long; they are already labelled history
  and were not reworded (Kevin asked for no unnecessary rewriting).

**Re-run after revision 2:** all nine checks pass. The 220 rows and 154 accepted notes are unchanged (counted before and
after); the milestones table adds no row to Complete; the one wording that read as "all 66 open rows are built" (STATUS
and the sync handoff) is corrected; STATUS's desk state is dated and sourced (launcher.log, the System event log, the live
checkout's reflog), with the installs marked as reported and the times as verified.

## 5. Decisions that need Kevin (substantive, not clarifications)

| # | Decision | Why it is substantive | Default if no decision |
|---|---|---|---|
| 1 | **Decided (Kevin, October 26):** G1–G3 and A1–A3 are committed future product milestones in PROJECT, kept separate from the 220-row Complete count until each acceptance contract is defined; not authorization to implement; never optional. Open from it: each milestone's acceptance contract, approved when Claude drafts it. | Scope: the milestones are product commitments. | — |
| 2 | **Reference-platform licence and side-by-side observation.** Does Kevin hold a DeepChart / DeepDOM licence, and does he want an observation session (screenshots of both platforms on the same feed; optional REA native-UI capture subject to the licence terms)? | Spending or use of a commercial licence; zero-purchase-first says none is assumed. | No observation; documentation verdicts stand as research. |
| 3 | **Deep Trades classes (E07 / F10.04):** authorize a read-only data check of whether the Rithmic feed's aggressor and passive order ids support the ■ / ◆ classes (the vendor states Rithmic L1 suffices). If yes, the rows could return from the appendix. | Moves rows between the appendix and Complete. | Stay in the appendix. |
| 4 | **DeepGamma catalog closeout (scope conflict 3):** approve the 14 + 5 name mapping now confirmed from the vendor's article titles ("Put & Call Walls" = Option Levels, "Total GEX Summary" = Option Summary Gex, "Gamma Levels" = Option Levels Advanced). | Closes a retained scope conflict. | Stays open. |
| 5 | **Backtest bracket simulation** (stop / targets / trailing / break-even) as a Capabilities improvement. | October 17 chose simple settings; this widens F15.05 / E13. | Not added. |
| 6 | **Shipped template / workspace starter pack** and **chain-capture retention beyond 30 days** (vendor keeps 9 months). | Product and disk decisions. | Not added; 30 days. |
| 7 | **F03** lightweight-charts 5.2.1 (unchanged, still open). | Dependency change. | No version change. |
| 8 | **The product-direction approval itself.** Given in principle on October 26 with three adjustments (milestones committed; after V1, Capabilities and Differentiation together by value; v16 as inspiration), applied in this revision; the merge proceeds under the gate. | Makes the reconciled plan authoritative. | — |

Everything else in this change set is a clarification of intent already in force (the October 7 equivalence policy, the
October 17 purpose, the October 21 scope direction, the October 25 operating policy) and needs no separate decision.

## 6. What is proposed, approved, and not merged

- **Proposed in revision 1 (this PR):** the vision and outcomes wording in PROJECT / AGENTS / CLAUDE / STATUS / DECISIONS, the dated
  notes in the handoff, research index and assessment, this report and the ChatGPT synchronization handoff.
- **Already approved and unchanged:** the 220-row scope and its 154 accepted rows; the licensed-data appendix (October
  17); the October 21 direction to build the full Complete scope; D02–D10; the V1 milestone and waves; the October 25
  operating policy and modified Gate A; all safety and execution boundaries.
- **Approved in principle (Kevin, October 26)** with three adjustments, which this revision applies: the Differentiation
  milestones are committed (separate from the 220 count, no implementation yet), after V1 the Capabilities and
  Differentiation work are prioritized together by value, and the v16 material is inspiration, not a mandatory UI design.
- **Merge:** PR #88 is merged under the gate (CI success and a fresh independent review on the exact final head, no
  unresolved finding, merge pinned to that head) and the merge is reported with its SHA. Nothing is installed on the desk
  by this branch (docs only); the ChatGPT workspaces have **not** been synchronized by Claude — Kevin does that from the
  merged version using the sync handoff.

## 7. Checks actually run for this change

Listed in the PR description with their results: the CI docs link check run locally against the branch base; anchor
text search; `git diff --stat` and an accepted-note count on PROJECT before and after; the GitHub CI workflow on the
pushed head; an independent review of the exact head commit (fresh reviewer, no author reasoning) and the resolution of
its findings. No application test, build, desk run or desk check was run — none applies to a docs-only change.

**Independent review of 729f75f (fresh reviewer, read-only, no author reasoning):** no blocking finding. Fixed in the
next commit: two wrong gamma source paths in PROJECT's extension points (the method constant is in `src/core/gex.mjs`,
the heatmap in `src/core/gex-heatmap.mjs`; carried into this report and the sync handoff); STATUS's description of what
PR #87 contained (now lists PRs #84–#87 separately); STATUS's "where things are" line for the session handoff (now
"procedures"); this audit's checks 3 and 4 reworded to what was actually diffed; the AGENTS purchase / REA condition
aligned to DECISIONS; a pending-approval qualifier on the PROJECT and AGENTS vision text; the assessment's revision
note put in the past tense; the sync-handoff "GPT owns reconciliation" item qualified as "if present"; the STATUS
decisions bullets folded; and, found while resolving them, the October 10 "GPT owns scope/status reconciliation" note
in PROJECT's built-capabilities table marked as history (Claude maintains the documents under the operating policy;
Codex / ChatGPT reviews PRs). The reviewer could not verify the endurance folder facts (desk PC only); they are dated
observations from the research session, counted as nothing.

**Independent review of 6024afb (fresh reviewer):** no blocking finding; fixed in af883f1 — the merge list in STATUS
(docs PRs #82 / #83 added), "gamma method registry" → constant and service, the audit naming the "Futures sources" row,
"Codex / ChatGPT reviews PRs" → independent review (Codex, or a fresh reviewer). **Review of af883f1:** nothing blocking.

**Revision 2 checks (2744a7f):** link check against `origin/main` (0 broken; git-ignored evidence paths not checked),
anchor check over the 11 changed files (the same 6 pre-existing em-dash slug false positives, none new), PROJECT
invariants before and after (95 feature rows, 154 accepted notes), AGENTS unchanged outside the direction paragraph and
the Order-of-work bullet, STATUS facts checked against launcher.log, the Windows event logs and the live checkout's
reflog, GitHub CI on the head. **Independent review of 2744a7f (fresh reviewer):** no blocking finding; eleven
non-blocking consistency items (this report's status line, §3 table label, decision-1 wording and §7 log; the
adjustment count in DECISIONS; the sample count, the Application-log source, the citation of Kevin's Codex decision and
the labelling of the 21:02 CT observation in STATUS; CLAUDE's arrow wording; the "join Complete" inference in PROJECT),
all fixed in 7cc7667, which got its own fresh review (no blocking finding; five residual phrasings fixed in the commit after it).
