# ChatGPT synchronization handoff — TradeDesk, October 26, 2026

Copy-ready mirror of the repository's authoritative documents for Kevin's ChatGPT **Trading HQ** Space (TradeDesk
Project Hub) and the dedicated **TradeDesk** ChatGPT Project. It is a mirror, not a specification: where it and the
repository differ, the repository wins. It becomes valid when PR #88 is merged; fill in the merge SHA then.

**Represents:** `main` at the merge commit of PR #88 (https://github.com/Double00kevin/TradeDesk/pull/88) —
**SHA: `________`** (fill in from GitHub after the merge; the proposed head is named in the PR). Until that merge, the
authoritative plan is `main` 4439267 with the October 25 wording, and this handoff is a proposal.

**Synchronization status:** the ChatGPT workspaces have **not** been updated by Claude. Kevin performs the update from
the merged version using the checklist at the end.

---

## 1. Definitive TradeDesk vision (copy)

TradeDesk is Kevin's own advanced, local (Windows), multi-market trading analysis platform — futures, stocks/ETFs,
options and whatever the connected feeds carry. It incorporates the best capabilities and ideas demonstrated by DeepChart
Pro, DeepDOM, DeepGamma and other leading platforms through TradeDesk's own transparent implementations, calculations,
workflows and ideas. Those products are references and sources of inspiration, not a product to clone: exact parity
with them is not the success metric, and a different calculation is not a defect when it delivers the approved analytical
purpose and is accurate, explainable, independently testable and reliable. Development is public-information-first and
zero-purchase-first. TradeDesk is analysis only: no order execution, no broker-account changes, no credential, login or
provider-account actions by any agent, no new data spending. The DeepChart v16 material is visual inspiration, not a
mandatory final UI design.

Long-term objectives (approved as objectives, not as immediate work): professional multi-asset charting, studies and
drawings; advanced DOM, footprint, order flow, liquidity heatmaps, depth analytics and volume analysis; reliable market
data, recording, history, replay, backtesting, alerts and journaling; options and gamma-exposure analytics including
custom GEX models, market relationships, levels and flow analysis; embedded AI that analyzes actual market data,
interprets multiple signals, interacts with TradeDesk's analytical tools and explains its findings; an extensible
architecture that admits new studies, models and AI capabilities without rebuilding the platform.

## 2. Authoritative repository and what each file owns

Repository: https://github.com/Double00kevin/TradeDesk (private). Live checkout on the desk PC:
`C:\Users\doubl\Projects\TradeDesk`, always on `main`.

| File | Owns |
|---|---|
| `PROJECT.md` | Product vision and outcomes; the full 220-row scope (features F06–F19, E records, study inventories, additional capabilities); each row's state and accepted evidence; completion requirements; the licensed-data appendix (outside Complete). The only place a row is added, removed or relabelled — by Kevin's decision. |
| `STATUS.md` | Current progress: accepted counts, what every open row needs, blockers, the wave in progress, what Kevin is asked for, the development log (newest first). |
| `DECISIONS.md` | Dated decisions with provenance, including the October 26 product direction and what it superseded. |
| `AGENTS.md` (entry point `CLAUDE.md`) | Execution policy for Claude Code: role, order of work, what is done without asking, the merge gate, desk and live-run rules, escalation. |
| `RUNBOOK.md` | Operator commands: start / stop / status, logins (Kevin only), backup, recovery, acceptance scripts. |
| `docs/ACCEPTANCE.md`, `docs/DEFINITIONS.md`, `docs/STUDIES.md`, `docs/OPTIONS.md`, `docs/LIVE_PROTOCOL.md`, `docs/TOOLS.md` | Checks and manual steps; TradeDesk's own study and model definitions; options / GEX rules; data protocol; runtime tool API. |
| `docs/research/deepcharts-parity-2026-10-26/`, `docs/DASHBOARD_RESEARCH.md` | Dated reference-platform inventories and research. Inform rows; never add them. |
| `docs/handoff/` | One dated report per change; dated plans are historical unless PROJECT or STATUS points at them. |

## 3. Verified development progress and remaining work (at `main` 4439267, October 26)

- **Scope:** 220 rows in Complete; 18 further rows in the licensed-data appendix, outside Complete.
- **Accepted on the desk: 154 of 220** (features 49/88, E records 17/28, additional capabilities 5/16, study inventory
  83/88). "Accepted" = the row's checks PASS on the desk on a current build against independent expected values from
  the recordings, and its look passed an independent review.
- **Open: 66 rows = 56 BUILT, 9 PARTIAL, 1 UNRESOLVED (F03).** Not all are fully built: BUILT means the bounded
  capability exists in source and waits for acceptance; PARTIAL means a related implementation exists but the agreed
  behaviour or its acceptance is unfinished; UNRESOLVED means conflicting records. They need: live Rithmic sessions
  (28 rows), Schwab during market hours (22), Kevin's physical checks or decisions (12), recordings or calendar days the
  desk does not have and PARTIAL closeouts (11); a row can be in more than one group.
- **Independently demonstrated equivalence with any commercial product: 0 of 220** — and that is not the goal.
- **Code:** `main` 4439267 (PR #87). The live checkout is at 4439267 (installed October 26 at 14:11 and 14:53 CT); the
  desk hub has run since 14:11:19 CT.
- **October 26 desk events:** the scheduled endurance run is FAILED / INCOMPLETE (system-wide memory exhaustion caused by
  `codex-computer-use.exe` at 09:18 CT; the supervisor restarted the hub in 6 s; 3 torn records dropped); an unexpected
  shutdown at 10:56 CT left no recording until 14:11 CT. Nothing was counted. Kevin's decision: Codex computer-use stays
  closed during acceptance runs. Details: STATUS "Desk state, October 26".
- **Reference research (October 26):** of 120 DeepChart / DeepDOM / DeepGamma studies, 55 equivalent to TradeDesk's by
  documentation, 37 comparable but materially different, 15 missing (13 need licensed CBOE data), 13 unverifiable
  (vendor publishes no method). Research only; no development batch was authorized from it.

## 4. Approved development priorities (three outcomes: V1 first, then 2 and 3 together by value)

1. **Foundation — V1 daily-use milestone (now).** The futures desk trustworthy for daily use on live Rithmic data: live
   data and history rows, stability (budgets, 6.5 h endurance), recovery (durable history, provider transition, backup),
   no defect that breaks real use. Waves: 1 test-system and stability fixes (offline, CI); 2 live acceptance during RTH
   (one job at a time; the October 26 endurance result is reviewed first); 3 closeout with an evidence table.
2. **Capabilities — professional analytical workstation.** The remaining rows in the approved group order (Schwab /
   gamma, journal, accessibility, live and own-definition items, recordings and calendar, looks residuals, PARTIAL
   closeouts, catalog closeout), then improvements chosen by analytical benefit, dependencies, reliability and effort on
   the current architecture. Improve existing features before duplicating. The reference research is an input; a vendor
   difference becomes a requirement only by Kevin's recorded decision in PROJECT.
3. **Differentiation — custom GEX analytics and embedded AI.** Essential objectives of the original vision; after V1
   they are prioritized together with the Capabilities work by analytical value, dependencies and practical importance,
   never postponed automatically until every remaining row and vendor-inspired improvement is complete. Their
   architectural requirements are protected in every change from now on (read-only access through the hub's contracts;
   no order / account / credential path; local-first — any model call leaving the PC is Kevin's spending and privacy
   decision; explainability with cited inputs; replay determinism; resource budgets; no invented data). Extension points
   exist today: the gamma method constant and service (`src/core/gex.mjs`, `server/desk/gex.mjs`, `src/core/gex-heatmap.mjs`) and options rules, the chain capture store with as-of
   history, the hub's read-only API routes, recorder / replay, the study library and Pattern Builder inputs, the runtime
   tool API with sandbox and budgets. G1–G3 (GEX) and A1–A3 (AI) are **committed future product milestones** in
   PROJECT (Kevin, October 26), kept outside the 220-row Complete count until each acceptance contract is defined, not yet
   authorized for implementation, and never optional.

## 5. GEX and embedded-AI objectives (short form for the Project instructions)

- *Custom GEX:* TradeDesk's own gamma-exposure models beyond the classic signed open-interest proxy (currently
  `cumulative_strike_gex_proxy_v1` on Schwab chains, QQQ→NQ / SPY→ES projection, spot-repriced zero gamma and envelopes,
  expected move, Black-76 for futures options); market relationships, levels and flow analysis on data the feeds supply.
  Classified dealer / market-maker flow needs licensed CBOE data and stays in the appendix.
- *Embedded AI:* an assistant inside TradeDesk that reads the desk's actual market data and study values through the
  hub's read-only contracts, interprets several signals together, uses TradeDesk's analytical tools (studies, levels,
  Pattern Builder, replay) and explains each finding by citing the instruments, values and times it used; evaluated on
  recordings like any study. No autonomous trading, ever.

## 6. Operating and approval boundaries (what Claude Code does and does not do)

- Never live order execution; never credential, login or provider-account actions (R\|Trader Pro and Schwab logins are
  Kevin's); no new data spending; no purchase, installation, launch or reverse engineering of commercial products.
- Claude works on feature branches in separate worktrees, never in the live checkout; opens PRs; merges only under the
  modified Gate A (CI success and a completed independent review, both on the exact head commit; focused checks reported;
  no unresolved finding; merge pinned to the head SHA). High-risk runtime changes get one deployment decision from
  Kevin per wave. The live checkout changes only to install a merged change (stop, `git pull --ff-only`, detached start),
  never during a live acceptance or endurance run. One resource-heavy job at a time.
- Escalated to Kevin in batches: product or scope decisions, spending, credentials / logins / trading, physical checks,
  the wave-level deployment decision.
- Every merge is reported with its PR or commit URL, exact SHA, summary, checks run and evidence still missing. After each
  docs merge Kevin receives the merge commit hash so the ChatGPT Project can be refreshed from that exact version.

## 7. What to update in ChatGPT (checklist for Kevin, after the merge)

| Where | What to change |
|---|---|
| Trading HQ Space → TradeDesk Project Hub, pinned summary / vision | Replace any "modelled on / parity with DeepCharts" wording with §1 of this handoff. Add the three outcomes (§4). |
| TradeDesk Project → instructions | Paste §1 (vision), §2 (files and ownership), §6 (boundaries) and §5 (GEX / AI objectives). State: "Repository truth at `main` <SHA>; PROJECT.md owns scope, STATUS.md owns progress, DECISIONS.md owns decisions, AGENTS.md owns execution policy." If the workspace holds instructions saying ChatGPT or GPT owns scope / status reconciliation (an October 10 PROJECT built-capabilities note said "GPT owns scope/status reconciliation"; PR #88 marks that split as history), replace them: Claude maintains the documents now; every PR gets an independent review (Codex, or a fresh reviewer that has not seen the author's reasoning) under the operating policy. |
| TradeDesk Project → progress note | Replace the counts with §3 (154 / 220; 66 open = 56 / 9 / 1, not "all built"; `main` SHA; live checkout at 4439267; the October 26 desk events). |
| Any saved "parity gap list" or "DeepCharts feature checklist" | Mark as reference research (October 26 folder); it is not the backlog. The backlog is PROJECT's rows and STATUS's needs table. |
| Open decisions list | Replace with the open items in [the reconciliation report §5](2026-10-26-product-direction-reconciliation.md) (items 2–7; item 1 is decided: committed milestones; item 8 is the approval given October 26). |
| Codex review instructions (if stored there) | Unchanged: review PRs independently on the exact head commit; findings must be resolved before merge; a review with no findings does not replace test evidence. |

**Do not** mark the workspaces as synchronized until these edits are made and read back against the merged files.
