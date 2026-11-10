# TradeDesk implementation evidence by row — October 26, 2026

Part of the [DeepCharts parity research](README.md). Read-only: taken from `PROJECT.md`, `STATUS.md`,
`docs/ACCEPTANCE.md` and `docs/handoff/2026-10-24-acceptance-status.md` on `main` **4439267** (PR #87). No test,
desk run or code change was made for this file. Counts were recounted from the acceptance status (154 of 220 accepted;
the groups below reproduce its lists exactly).

## Evidence classes used in the comparison

A capability is judged by the strongest evidence that exists for it, never by the presence of code alone.

| Class | Meaning | How it was established |
|---|---|---|
| **A — accepted on the desk** | The row's automated checks PASS on Kevin's desk on a current build against the 2026-10-12 / 2026-10-23 recordings (independent expected values re-derived from the recording files, never from desk code), and its screenshot "look", where the row has one, PASSed an independent reviewer who had not seen the code. | PROJECT row notes "Accepted on the desk October NN (check ids, report folder; look id, looks run)". |
| **B — built, harness PASS, not yet accepted** | Checks exist and have passed somewhere (older build, container, or offline), but the row still needs a live session, Schwab during market hours, a recording the desk does not have, or a physical check only Kevin can do. | Acceptance-status groups 1–5. |
| **C — built, offline evidence only** | Hand-worked / reference tests and type / build pass; no desk-level check has been run on real data. | PROJECT row text "offline-verified only" (none of the Complete rows are only in this class any more; every row has at least a harness check on the desk or a named reason). |
| **D — PARTIAL** | Part of the row is built; a named part is missing or depends on data. | PROJECT state PARTIAL. |
| **E — UNRESOLVED / decision** | An engineering decision Kevin keeps (F03). | PROJECT. |
| **F — BLOCKED, licensed-data appendix** | Outside Complete by Kevin's October 17 decision: needs classified option flow, participant labels or order-to-trade linkage that neither feed supplies. | PROJECT appendix. |
| **G — excluded by product decision** | Order execution, trade copier, risk manager, broker/order connectivity. TradeDesk is analysis only (Kevin, October 17 and 21). | PROJECT "Boundaries". |

## Counts on main 4439267

| Kind | Rows | Class A | Not accepted (B / D / E) | Appendix (F) |
|---|---|---|---|---|
| Features F06–F19 (Complete) | 88 | 49 | 39 = 35 BUILT, 4 PARTIAL (F14.05, F18.01, F18.05, F19.08) | 7 feature ids (F10.04, F14.06, F14.08–F14.12) |
| E records E01–E39 (Complete) | 28 | 17 | 11 = 10 BUILT, 1 PARTIAL (E26) | 11 (E07, E23, E25, E30, E31, E34–E39) |
| Additional retained capabilities | 16 | 5 | 11 = 8 BUILT, 2 PARTIAL (Durable history; One provider owner), 1 UNRESOLVED (F03) | — |
| Study inventory (31 conventional, 14 context, 20 flow, 15 DOM catalog names, 8 named implementations) | 88 | 83 | 5 = 3 BUILT, 2 PARTIAL (ADR Target; IV and Black-76) | — |
| **Total** | **220** | **154** | **66 = 56 BUILT, 9 PARTIAL, 1 UNRESOLVED** | **18** |

**What "accepted" does and does not establish.** Class A means TradeDesk's own definition produced the numbers an
independent re-derivation from the recording files expected, and a reviewer who had not seen the code accepted the
screenshots. It is evidence that TradeDesk does what TradeDesk's documents say. **No row has been compared with the
commercial products' output.** Independently demonstrated equivalence with DeepChart Pro, DeepDOM or DeepGamma: **0 of
220.** The equivalence verdicts in [comparison.md](comparison.md) §0 are therefore by documentation only.

The October 26 endurance run (`runtime\acceptance\2026-10-26\endurance-081322`, 08:13–15:07 CT) has its sample log but
no judged report in the folder at 16:20 CT; nothing from it is counted here.

## Rows not yet accepted, with what each still needs

Copied from the acceptance status (October 24) plus the October 25 Sunday checks (STATUS): PLL-SEARCH, PLL-CAPS and
PLL-MARKET-STATE PASSed on live Rithmic outside RTH on October 25, but no row count was changed, so they stay in class B.

| Row | State | Class | What it needs |
|---|---|---|---|
| F06.01, F06.04, F08.07/E11, F08.09, F18.03, Flow: Overlay Symbol | BUILT | B | Rithmic minute / tick history on a live connection (any session). |
| F06.07, F10.01, F11.01, F15.06, F19.08 (budget parts) | BUILT / PARTIAL | B | `budgets.mjs --phase live` and the 6.5 h endurance on a current build during RTH. |
| F11.02, F11.05, F11.06, F15.03/E12, F15.04, F17.01, F17.02, F17.03 (Rithmic part), F17.04, F18.02 (live part), F01 precision (ZN DOM), Watchlist and confluence, Scanner | BUILT | B | Live RTH steps (`platform-live.mjs`, live DOM / tape, live alert, variable-tick instrument). |
| Durable history and shared events; One provider owner and controlled transition | PARTIAL | D | END-LOSS on a current build; desk restart with R\|Trader Pro connected; as-of corrections / deduplication / history-merge acceptance on real recordings. |
| F14.01, F14.02, F14.03, F14.04, F14.07, E21, E22, E24, E27, E28, E29, E32, E33, F17.03 (Schwab part), F18.04, F19.04, Context: Confluence Identifier (gamma members), Named: Net GEX | BUILT | B | Schwab chains during market hours (QQQ / SPY captures every minute while the desk runs). |
| F14.05 / E26 | PARTIAL | D | Expected-move calibration needs 20 daily pairs of the desk's own captures (≈ 4 weeks). |
| F18.05; Named: Implied volatility and Black-76 gamma | PARTIAL | D | SPX option contract policy via Schwab; CME options entitlement (Kevin); IV unit confirmation live. |
| F08.08, F16.01–F16.05, F19.05, F19.08 (second monitor), F02, Backup and recovery | BUILT | B | Kevin: chime, his own R\|Trader Pro CSV, monitors, Narrator, a backup folder. |
| F03 | UNRESOLVED | E | Kevin's lightweight-charts 5.2.1 decision. |
| F07.03, F17.05, F18.02 (holiday) | BUILT | B | Recordings the desk does not have (ESH7 beside ESZ6; a market in another currency) or a calendar day (Thanksgiving 2026-11-26). |
| F18.01 | PARTIAL | D | 41 CME holiday halt / early-close rows unconfirmed (table data). |
| F04, F05 | BUILT (umbrella) | B | Accepted when every row under them is. |
| Preserved history and provenance | BUILT | B | PL-COVERAGE / PL-PROVENANCE desk check pending. |
| Conventional: ADR Target | PARTIAL | D | Label controls not confirmed in code. |

## Accepted rows (class A) grouped by vendor workflow area

These are the rows whose checks PASS on the desk and whose looks passed independent review; they are the basis of
every "TradeDesk provides" statement in the assessment.

| Vendor area | Accepted TradeDesk rows |
|---|---|
| Chart construction, bar types, series, navigation | F06.02, F06.03, F06.05, F06.06 (F06.01 / F06.04 / F06.07 values PASS on the recording; live history parts open) |
| Drawings and inspection | F07.01, F07.02, F07.04, F07.05, F07.06, F07.07 |
| Study framework, inputs, VWAP, Deep Delta, own studies | F08.01–F08.06; conventional 30 of 31; context 14 of 14 built, 13 accepted (Confluence pending gamma members); flow 20 of 20 built, 19 accepted (Overlay Symbol pending history) |
| Footprint, profiles, TPO, statistics | F09.01–F09.08; E02, E03, E04, E05, E06 |
| Tape, bubbles, big trades | F10.02, F10.03, F10.05; E17, E18 |
| DOM ladder and DOM studies | F11.03, F11.04; all 15 DOM catalog names (Absorption … VWAP + Envelopes) |
| Heatmap, book changes, MBO inference | F12.01–F12.05, F13.01–F13.06; E08, E09, E10, E14, E15, E16, E19, E20 |
| Options | F14.13 (as-of history); the rest of F14 / E21–E33 are built and wait for Schwab in market hours |
| Replay, Pattern Builder, backtest | F15.01, F15.02, F15.05; E13 |
| Journal | none accepted (built; needs Kevin's own CSV) |
| Platform: workspace, templates, themes, export, tools, diagnostics | F19.01, F19.02, F19.03, F19.06, F19.07; Runtime tool installation; Read-only diagnostics; Correlation viewer; Manual prep and session review; Full trading-day coverage |

## What TradeDesk deliberately does not have (class G)

Order entry, OCO strategies, trade copier, portfolio / wallet, orders window, risk manager, broker and prop-firm
account connections. These exist in the vendor help center (Trading, Connection and General categories) and are
outside TradeDesk's agreed product ("never live order execution"; PROJECT "Boundaries").
