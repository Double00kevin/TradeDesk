# Desk acceptance status per PROJECT row — October 24, 2026 (rounds 3, 4 and 6 applied)

Docs only. First pass `docs/project-accepted-oct23` (from main fd00c95, PR #57): the October 23 desk reports. This refresh `docs/project-accepted-oct24` (from main e5734fb): the October 24 desk reports and looks review below. No code, harness, engine or row-state change. Evidence: Kevin's desk run reports (`runtime\acceptance\<date>\<folder>\report.json`, label `desk`), the October 22 desk results already written in PROJECT, and an independent reviewer's verdicts on the looks-suite screenshots.

| Report folder | Command / day | Build (main at the run's start) | Result used |
|---|---|---|---|
| run-191533 | `run.mjs --suite charts,flow,studies`, 2026-10-12 replay | bb42091 | 219 PASS / 10 SKIP / 0 FAIL |
| platform-195011 | `--suite platform --day 2026-10-23` | 3ee8c53 | 31 PASS / 9 SKIP (PL-DAY-COVERAGE PASS) |
| platform-203732 | platform, 2026-10-22 | 3ee8c53 | PL-PREP, PL-REVIEW PASS (its PL-RESTART FAIL: nobody started the desk; superseded) |
| platform-210540 | platform `--with-restart`, 2026-10-23 | 3b7610b | PL-RESTART PASS (its PL-ASOF FAIL superseded) |
| platform-215748 | PL-ASOF, 2026-10-23 | e68a3e2 | PL-ASOF PASS |
| platform-final-180223 | `--suite platform-final`, 2026-10-12 | 787510b | PL-PROVENANCE, PL-BACKUP, PL-EMCAL PASS |
| platform-171533 | `--suite platform`, 2026-10-12 | 787510b | not needed: every check it holds is in a newer run |
| **run-025918** (Oct 24) | `run.mjs --suite charts,studies --day 2026-10-23` — two-session replay (2026-10-22 session before the 2026-10-23 target, 11:58 CT) | b76f078 | 178 PASS / 3 SKIP / 0 FAIL — SKIPs: DRAW-ROLLPASTE (needs ESH7), STUDY-MBOINPUT and STUDY-DD-ORDER (replay MBO warm-up fix not yet on main; both PASS in run-191533) |
| **budgets-seeks-002327** (Oct 24) | `budgets.mjs --phase seeks` | fd00c95 (engine v16, day keyframes) | 4/4 PASS — cold 36.4 s state / 38.0 s delivered, checkpoint 2.6 s, forward 3.6 s, keyframe 0.57 s |
| **budgets-reopen-004011** (Oct 24) | `budgets.mjs --phase reopen` after a desk stop / start | fd00c95 | 2/2 PASS — exact 0.78 s state / 3.4 s delivered, cold 34.5 s / 37.0 s |
| **looks review** (Oct 24) | `run.mjs --suite looks` screenshots, run-020905 (2026-10-12 replay) and run-021545 (2026-10-23 replay), both 11:58 CT | a66dccc | independent reviewer's verdict per look: PASS counts as the row's look step done; FAIL / CANNOT-JUDGE stays pending |
| **run-081302** (Oct 24) | `run.mjs --suite charts,studies --day 2026-10-23` | ff61ccf (after PR #63, the harness TD Pace lookback fix; engine v18) | 180 PASS / 1 SKIP / 0 FAIL (SKIP: DRAW-ROLLPASTE needs ESH7); STUDY-PACE-EVENTS, STUDY-MBOINPUT, STUDY-DD-ORDER PASS |
| **looks round 3** (Oct 24) | `run.mjs --suite looks`, run-125433 (2026-10-23) and run-134730 (2026-10-12), both 11:58 CT | d6337ca (PRs #66–#71) | fresh independent reviewer per day: 10-23 15 PASS / 3 FAIL (E08, E18 setup, confluence) / E20 PASS; 10-12 13 PASS / 2 FAIL (F13.05 ask-threshold readout, confluence) / 2 CANNOT-JUDGE (F13.03 no band that day, E08) |
| **looks round 4** (Oct 24) | `run.mjs --suite looks`, run-145958 (2026-10-23) and run-155338 (2026-10-12) | b686d8a (PRs #72, #73) | 10-23: 18 PASS, confluence Watchlist look PASS / Context CANNOT-JUDGE (no gamma levels on a replay), 0 FAIL; 10-12: 15 PASS / F13.05 FAIL on the ask-threshold readout (595, the pre-fix build) / CANNOT-JUDGE F13.03 (no band that day) and E08 (baseline never full) |
| **run-163232** (Oct 24) | `--suite looks --looks F13.05,E10 --day 2026-10-12` | a02de0e (PR #75, TD Wall legend thresholds) | F13.05 legend 1 / 557.50 / 600.00 = harness (PM check of the screenshot); E10 unchanged |
| **looks round 6** (Oct 24) | `run.mjs --suite looks`, run-183238 (2026-10-23) and run-192407 (2026-10-12) | 0eaa88d (PR #77 legibility, PR #78 td-regime v2) | 10-23: 19 PASS / 0 FAIL; 10-12: 16 PASS / 0 FAIL / 3 CANNOT-JUDGE (F13.03 no band, E08 baseline, E18 only 2 sweeps — day limits); E20 PASS under v2 on both days (10-12 across the gap); no number disagreed |

## Rule (applied by a script)

A script (session scratchpad `acc24/accept-status.mjs`; not committed) parses `docs/ACCEPTANCE.md` (`## Matrix` and `## Study inventory`: 220 rows → required check ids and the manual step) and the reports (check id → status; a budgets report's `verdicts` count as checks), and maps each row to its PROJECT line. A row is **accepted on the desk** when every required check id has a PASS in a desk report on a build at or after the row's code (all runs are after PR #44 / #49), its manual step is "None beyond …", "None (… automated)", "Automated …; nothing manual", optional, a SKIP re-run that the checks themselves cover, or a look the October 24 review passed; rows it says "See …" are accepted with the row they point to; its PROJECT state is BUILT, and its PROJECT note carries no open live (C) or Kevin (D) item. Judgments the script encodes, each listed here so they can be checked:

- Nine DOM catalog rows' manual steps say "(batch acceptance/flow2)": that batch's checks do exactly those steps and passed (run-191533) — Big Trades = FL-DOM-BIGTRADES, Book Speed = FL-DOM-BOOKSPEED, Cumulative Iceberg/Stop = FL-DOM-ICESTOP + FL-SIG-CUMTEXT, CVD = FL-DOM-CVD, Delta Bar = FL-DOM-DELTABAR, POC Dynamic = FL-DOM-POC, Session Imbalance = FL-DOM-SESSIMB, Volume Swing = FL-DOM-VSWING, VWAP + Envelopes = FL-DOM-VWAP-PERIODS. "Volume/Delta Sprint" ("automated there") = ST-SPRINT. The matrix text predates these checks; `scripts/acceptance/study-matrix.mjs` could list them on those rows (not changed here: docs only).
- Looks: a look whose October 24 verdict is PASS counts as done — F07.01, F07.04, F09.06 (both days), E04, E18 (both days; Flow: Stop Spotter points to it), On Candle Stats, Annotations Overlay, Text on Chart, DOM Volume, Unfinished Auction Tracker (2026-10-12); F13.05 (also F08.07's TD Wall look) and E10 on 2026-10-23, where walls exist (2026-10-12: CANNOT-JUDGE, no wall in the window). F19.05's High Contrast first look passed but its step is Kevin's monitors with a pop-out, so it stays in group 3. FAIL / CANNOT-JUDGE looks stay pending (group 5) with the verdict. PR #60 (after the screenshots; drawing only, no study value change) also touched the drawing of E10 (labels thinned), E18 / Stop Spotter (note names the linked bar type), On Candle Stats (newest complete mark solid) and DOM Volume (% header "% session"); their reviewed values, positions and states are unchanged, so their PASS stands — PR #60's own desk checklist re-looks them cosmetically. Delta % Highlight's FAIL was the glyph defect PR #60 fixed: pending until re-looked.
- Seek / reopen budgets: only the October 24 runs on fd00c95 (after PRs #50, #54, #56) are used; October 22 results are not. The October 23 endurance run (build 48bef16, before PRs #42–#49) predates the fixes, so the live budgets / END-* count as not run on a current build. F15.02 keeps its October 22 note; BUD-SEEK-FWD PASS (budgets-seeks-002327) reconfirms it.
- PR #50 (3ee8c53) changed `src/core/book.mjs` after run-191533 (bb42091): its handoff proves identical replay results (reference test against 787510b), so the flow rows checked on bb42091 count.
- STUDY-PACE-EVENTS (F08.06) PASS in run-025918. PR #60's handoff notes the suite's expected TD Pace calculation starts at its 75-min lookback (10:43 CT on 2026-10-23) as if it were a restart; a harness follow-up is open. The check passed as written.
- HARNESS-RESTORE FAILs in platform-203732 / platform-210540 (a replay left saved) are harness integrity, not a PROJECT row.
- PARTIAL rows whose checks all pass stay unaccepted with their PROJECT reason (F18.01: PL-SESSIONS PASS; E26: PL-EMCAL PASS; ADR Target: ST-ADR PASS in run-025918 — its PROJECT note, which only accepted rows' notes change here, still says the check is pending).

## Counts

Rows noted as accepted on the desk: **154 of 220** (66 not accepted). October 24 morning: 125 → 147 (+22); round 3: 147 → 153 (+6); round 4: 153 → 154 (+1, E08). By kind: features 49 of 88, E records 17 of 28, additional capabilities 5 of 16, study inventory 83 of 88. (October 23 pass: 17 → 125.) Recounted from PROJECT.md (`**Accepted on the desk October …**` notes) against the 220 ACCEPTANCE.md rows.

Newly accepted October 24, round 3 (6; PROJECT notes "**Accepted on the desk October 24** (… looks run-125433 / run-134730 on main d6337ca, reviewed October 24 round 3)"):
- **Features (2):** F08.06 (STUDY-OWN, STUDY-PACE-EVENTS PASS in run-081302, after PR #63's lookback fix); F13.03 (ST-RELOAD + look PASS on 2026-10-23, CME:RTYZ6 band; 2026-10-12 has no band on any instrument).
- **E records (2):** E15 (as F13.03); E20 (ST-E20 + look PASS both days, after PR #67).
- **Study inventory (2):** Flow: Delta % Highlight; DOM: Important Levels (checks + look, both days).

Round 6 (no count change): E20 re-accepted under td-regime v2 (PR #78), look PASS on both days; the round-4 legibility fixes (PR #77) confirmed on both days.

Newly accepted October 24, round 4 (1): **E08** (ST-E08 PASS in run-081302; look E08 PASS on 2026-10-23, every listed event checked on its bar, run-145958; 2026-10-12 CANNOT-JUDGE as the row expects, baseline never full).

Finding on an accepted row, resolved: F13.05 on 2026-10-12 showed the TD Wall legend's ask threshold as 595 where the book gives 600. Desk defect (thresholds held 1 s at the order feed's reconcile point after a seek), fixed by PR #75; re-shot in run-163232: 600.

Newly accepted October 24 (PROJECT notes "**Accepted on the desk October 24** (<check ids> PASS, <report folders>; look <id> PASS, reviewed October 24, <looks run>)"; their trailing "desk check pending" clause removed):
- **Features (8):** F06.06, F09.04, F09.05, F15.01 (checks; F15.01 with BUD-SEEK-COLD); F07.01, F07.04, F09.06, F13.05 (checks + look). (An earlier version of this list also named F08.06, which was held back that morning; it is accepted in round 3 above.)
- **E records (4):** E03 (as F09.04); E04, E10, E18 (checks + look).
- **Study inventory (10):** conventional Pivot Points; context Auction Gap Tracker, Important Levels; named Session levels (two-session checks); flow Stop Spotter (as E18), On Candle Stats, Annotations Overlay, Text on Chart; DOM Volume; named Unfinished Auction Tracker (checks + look).

Accepted October 23 (108; PROJECT notes "**Accepted on the desk October 23** (<check ids> PASS, <report folder>)"; their trailing "desk check pending" clause removed):
- **Features (30):** F06.02, F06.03, F06.05, F07.06, F08.01, F08.02, F08.04, F08.05, F09.01, F09.02, F09.03, F09.08, F10.02, F10.03, F10.05, F11.03, F11.04, F12.01–F12.05, F13.01, F13.02, F13.04, F13.06, F14.13, F19.01, F19.03, F19.06.
- **E records (8):** E01, E02, E05, E09, E14, E16, E17, E19.
- **Additional (3):** Correlation viewer, Manual prep and session review, Full trading-day coverage.
- **Study inventory (67):** conventional 29 (all but ADR Target and Pivot Points); context 10 (Absolute Levels, Divergence Detector, FVG Identifier, Gap Detector, Session Marker, Session Imbalance, Shift Candle, Swing Point, Volume Swing, Volume/Delta Sprint); flow 14 (Bar POC, Dynamic POC, Delta Bar, Delta Cumulative Candlestick / Histogram, Imbalance Rejector, Imbalance Tracker, Ratio Highlight, Speed of Tape, Speed of Tape (Instant), Unfinished Auction, Volume, Market Statistics, Overlay Chart); DOM 11 (Absorption, Big Trades, Book Speed, Cumulative Iceberg/Stop, CVD, Delta Bar, POC Dynamic, Session Imbalance, Spread Bid/Ask, Volume Swing, VWAP + Envelopes); named 3 (Session VWAP and deviation bands, Imbalance and stacked imbalance, Higher timeframe overlay).

## Not accepted — what remains

A row with items in more than one group is listed in each, with only that group's items ("also group N").


### 1. Needs live Rithmic — Globex from Sunday 17:00 CT, or Monday RTH (08:30–15:00 CT)

`platform-live.mjs` (PLL-SEARCH, PLL-CAPS, PLL-MARKET-STATE) and Rithmic minute / tick history work on any live session; PLL-WATCHLIST, PLL-SCANNER, PLL-ADD, the live DOM / tape steps and `budgets.mjs --phase live` need RTH; END-RUN / END-LOSS are the 6.5 h endurance run (start before 08:30 CT).

- **F06.01** (BUILT) — Live RTH: Intraday history 5 days on a minute-history chart loads 5 days (band reaches 5 sessions back)
- **F06.04** (BUILT) — Live RTH chart: minute history before the tape shaded and labelled "minute history"; a band bar's hover says source minute history; live Rithmic tick history: sessions served, time per session, and provenance on real data (PROJECT C item)
- **F06.07** (BUILT) — BUD-INPUT not run on a current build (live budgets / 6.5 h endurance during RTH)
- **F08.07** (BUILT) — TD ORP projections with ≥ 20 sessions of minute history (Rithmic history on a live connection)
- **F08.09** (BUILT) — Gap Detector on a minute-history chart = `run.mjs --print-expected charts` F08_09 values (Rithmic minute history)
- **F10.01** (BUILT) — BUD-DATALAT not run on a current build (live budgets / 6.5 h endurance during RTH); live RTH: new ESZ6 prints appear in T&S within 1 s with BUY / SELL
- **F11.01** (BUILT) — BUD-DATALAT not run on a current build (live budgets / 6.5 h endurance during RTH); live RTH: DOM footer reads "book ready + MBO" and the spread follows the live BBO
- **F11.02** (BUILT) — live RTH: with min order size 5 a changed row shows dim until its read answers, then the filtered size
- **F11.05** (BUILT) — live RTH with a dated settlement: context-line prior close = prior settlement and date
- **F11.06** (BUILT) — live RTH: "stale" after 5 s without book updates; "rebuilding" from a feed gap to the next image
- **F15.03** (BUILT) — live MBO check: Deep Delta "Order" values start when the per-order feed starts (PROJECT C item)
- **F15.04** (BUILT) — alert from the saved rule on a live market fires once at the bar close, logged
- **F15.06** (BUILT) — BUD-HUB not run on a current build (live budgets / 6.5 h endurance during RTH)
- **F17.01** (BUILT) — PLL-SEARCH not run (platform-live.mjs on live Rithmic)
- **F17.02** (BUILT) — live check on a variable-tick instrument (e.g. a CME futures option; none is recorded) (PROJECT C item)
- **F17.03** (BUILT) — PLL-CAPS not run (platform-live.mjs on live Rithmic) *(also group 2)*
- **F17.04** (BUILT) — PLL-ADD not run (platform-live.mjs on live Rithmic)
- **F18.02** (BUILT) — PLL-MARKET-STATE not run (platform-live.mjs on live Rithmic) *(also group 5)*
- **F18.03** (BUILT) — continuous ES chart (daily, live history): roll marks at 2026-09-10 and 2026-12-10 with back / ratio labels
- **F19.08** (PARTIAL) — BUD-FRAME, BUD-INPUT, BUD-DATALAT, BUD-BHEAP, BUD-HUB, END-RUN not run on a current build (live budgets / 6.5 h endurance during RTH) *(also group 3, 5)*
- **E11** (BUILT) — TD ORP projections with ≥ 20 sessions of minute history (Rithmic history on a live connection) (via F08.07)
- **E12** (BUILT) — live MBO check: Deep Delta "Order" values start when the per-order feed starts (PROJECT C item) (via F15.03); alert from the saved rule on a live market fires once at the bar close, logged (via F15.04)
- **F01 instrument-aware precision** (BUILT) — ZN is not among the replay's instruments (PL-PRECISION covered 6J and the other currencies): open the live ZNZ6 DOM and compare its 32nds
- **Watchlist and confluence** (BUILT) — PLL-WATCHLIST not run (platform-live.mjs on live Rithmic); its confluence look PASSed in round 4 (run-145958, run-155338)
- **Scanner** (BUILT) — PLL-SCANNER not run (platform-live.mjs on live Rithmic)
- **Durable history and shared events** (PARTIAL) — END-LOSS not run on a current build (live budgets / 6.5 h endurance during RTH) *(also group 5)*
- **One provider owner and controlled transition** (PARTIAL) — END-LOSS not run on a current build (live budgets / 6.5 h endurance during RTH); R|Trader Pro stays connected through a desk stop / start (live); stays PARTIAL: full session / recovery / rollback evidence on live sessions
- **Flow: Overlay Symbol** (BUILT) — multi-day overlay from history bars: look at a two-day overlay (Rithmic history)

### 2. Needs Schwab during market hours

Gamma / chain steps need live Schwab chains (QQQ / SPY; captures every minute while the desk runs). F14.05 and E26 also need weeks of the desk's own captures.

- **F14.01** (BUILT) — Gamma panel QQQ→NQ at the latest capture: OI, volume and GEX totals of 3 expiries = the capture's sums
- **F14.02** (BUILT) — NQZ6 chart GAMMA levels, expiry filter all / 0DTE = the gamma panel's for the same capture
- **F14.03** (BUILT) — after ≥ 2 captures: net / split GEX profile and TD GEX Heatmap (buckets = captures, net = profile sum)
- **F14.04** (BUILT) — Hedging view: class at spot and both crossings = DEFINITIONS TD Hedging Profile on that capture
- **F14.05** (PARTIAL) — expected-move bands from a live chain's ATM IV = OPTIONS §13 formula; stays PARTIAL: EM calibration needs ~4 weeks of own chain captures during RTH (20 daily pairs; PL-EMCAL PASS reports "insufficient sessions")
- **F14.07** (BUILT) — NQ chart Call/Put Volume and Option Summary panes = the capture's sums
- **F17.03** (BUILT) — with Schwab connected and a stock watched, PLL-CAPS lists the Schwab row; reasons read sensibly *(also group 1)*
- **F18.04** (BUILT) — AAPL split 2020-08-31 ratio 4: adjusted closes before 08-31 = close ÷ 4 (Schwab daily bars)
- **F18.05** (PARTIAL) — instrument info of an SPX option (Schwab): European, cash-settled, multiplier 100 *(also group 5)*
- **F19.04** (BUILT) — with Schwab connected each preset draws its chain part on the NQ chart (P1 … P7)
- **E21** (BUILT) — Gamma panel QQQ→NQ at the latest capture: OI, volume and GEX totals of 3 expiries = the capture's sums (via F14.01)
- **E22** (BUILT) — NQZ6 chart GAMMA levels, expiry filter all / 0DTE = the gamma panel's for the same capture (via F14.02)
- **E24** (BUILT) — NQZ6 chart GAMMA levels, expiry filter all / 0DTE = the gamma panel's for the same capture (via F14.02)
- **E26** (PARTIAL) — expected-move bands from a live chain's ATM IV = OPTIONS §13 formula (via F14.05); stays PARTIAL with F14.05 (PL-EMCAL PASS, platform-final-180223)
- **E27** (BUILT) — after ≥ 2 captures: net / split GEX profile and TD GEX Heatmap (buckets = captures, net = profile sum) (via F14.03)
- **E28** (BUILT) — after ≥ 2 captures: net / split GEX profile and TD GEX Heatmap (buckets = captures, net = profile sum) (via F14.03)
- **E29** (BUILT) — Hedging view: class at spot and both crossings = DEFINITIONS TD Hedging Profile on that capture (via F14.04)
- **E32** (BUILT) — NQ chart Call/Put Volume and Option Summary panes = the capture's sums (via F14.07)
- **E33** (BUILT) — NQ chart Call/Put Volume and Option Summary panes = the capture's sums (via F14.07)
- **Context: Confluence Identifier** (BUILT) — with Schwab gamma levels: a band naming a gamma level among its members (look)
- **Named: Net GEX** (BUILT) — Gamma panel Net GEX = Σ the capture's per-strike GEX (Schwab during RTH)
- **Named: Implied volatility and Black-76 gamma** (PARTIAL) — IV units of LEVELONE_OPTIONS and schwab-fop Black-76 gamma vs the formula; stays PARTIAL: entitled real inputs and unit acceptance *(also group 3)*

### 3. Needs Kevin

Kevin's own journal, files, folder, monitors, hearing, screen reader, entitlement or decision.

- **F08.08** (BUILT) — hear the chime once when ALERT-DRAWING fires; a study alert (RSI crosses 50) likewise
- **F16.01** (BUILT) — PL-JOURNAL-IMPORT SKIP: Kevin's journal is not empty (the harness never imports into it); import Kevin's own R|Trader Pro CSV twice: preview counts match, second import adds 0
- **F16.02** (BUILT) — PL-JOURNAL-REVIEW SKIP: Kevin's journal is not empty (the harness never imports into it); on one of Kevin's trades: tag + screenshot; Replay opens his recording 2 min before entry
- **F16.03** (BUILT) — PL-JOURNAL-LEDGER SKIP: Kevin's journal is not empty (the harness never imports into it); Kevin's trades: FIFO and average totals equal his platform statement
- **F16.04** (BUILT) — PL-JOURNAL-HYPO SKIP: Kevin's journal is not empty (the harness never imports into it)
- **F16.05** (BUILT) — PL-JOURNAL-EXPORT SKIP: Kevin's journal is not empty (the harness never imports into it); export Kevin's journal (JSON, trades CSV) and keep the files
- **F19.05** (BUILT) — High Contrast first look PASS (Oct 24: chart, DOM legible; DOM ladder body not #000 — theme repaint fixed by PR #60); a pop-out on Kevin's monitors remains
- **F19.08** (PARTIAL) — move a pop-out to the second monitor and back: it redraws *(also group 1, 5)*
- **F02 accessible chart identity** (BUILT) — Narrator on: Tab into a chart, Shift+← / → read bars aloud; panel names read with instrument and state
- **F03 chart-library patch evaluation** (UNRESOLVED) — UNRESOLVED engineering decision (no acceptance check)
- **Backup and recovery** (BUILT) — Kevin's folder: TradeDesk.cmd backup <folder> prints "verified … n of n hashes equal"
- **Named: Implied volatility and Black-76 gamma** (PARTIAL) — CME options entitlement (Kevin) *(also group 2)*

### 4. Needs a two-session replay

None remain: run-025918 (`run.mjs --suite charts,studies --day 2026-10-23`, the 2026-10-22 session as the earlier one) passed every check that had SKIPped for want of an earlier session — CH-PREVCLOSE, STUDY-SESSIONLEVELS, PROF-COMPOSITE2, PROF-NAKED, ST-ADR, ST-PIVOTS, ST-AGAP, ST-IMPORTANT — and STUDY-PACE-EVENTS on the gap-free baseline. ADR Target (PARTIAL) and DOM Important Levels (look) remain in group 5 for other reasons.

### 5. Other

Looks still pending (FAIL / CANNOT-JUDGE on October 24; Claude can re-look on the desk with `run.mjs --suite looks`), other recordings or calendar days, umbrella rows, and PARTIAL / UNRESOLVED reasons.

- **F07.03** (BUILT) — DRAW-ROLLPASTE SKIP: needs a second ES contract in the replay (record CME:ESH7 beside ESZ6 for a session, then `--keys …,CME:ESH7`)
- **F17.05** (BUILT) — mapped FX overlay case: needs a market in another currency (e.g. EUREX:FDAXZ6) in a replay or live; CH-OVERLAY-FX passed only the same-currency refusal
- **F18.01** (PARTIAL) — stays PARTIAL (table data): 41 CME holiday halt / early-close rows unconfirmed (CME trading-hours page, readable in a browser on the desk PC); overnight/reset acceptance; PL-SESSIONS itself PASS (platform-195011)
- **F18.02** (BUILT) — on a holiday or halt day the chip shows closed / halted with the calendar reason (next CME holiday: Thanksgiving, 2026-11-26) *(also group 1)*
- **F18.05** (PARTIAL) — stays PARTIAL: contract-specific exercise / expiry-time / settlement / multiplier policies (futures-option style only if supplied; Rithmic expiry zone unconverted) *(also group 2)*
- **F19.08** (PARTIAL) — stays PARTIAL: browser cost of the full snapshot after each back-fill merge (protocol decision after a desk re-measure) *(also group 1, 3)*
- **F04 chart workflow** (BUILT) — umbrella row: accepted when every F06–F19 row is
- **F05 flow/options exploration** (BUILT) — umbrella row: accepted when its F09–F15 and E rows are
- **Preserved history and provenance** (BUILT) — TradeDesk.cmd provenance view lists each day's versions; a damaged segment named with records read / dropped
- **Durable history and shared events** (PARTIAL) — stays PARTIAL: as-of corrections, deduplication, history merge, power-loss / multiwriter acceptance on real recordings *(also group 1)*
- **Conventional: ADR Target** (PARTIAL) — stays PARTIAL: label controls not confirmed in code

## Suggested order

1. Now (market closed): minor legibility follow-ups from round 6 (label width over neighbouring candles, bid/ask axis label under the last price, drawing labels under candles, TD Pace pane legend); no number disagreed.
2. Sunday from 17:00 CT: `platform-live.mjs` (PLL-SEARCH, PLL-CAPS, PLL-MARKET-STATE), Rithmic history steps (F06.01, F08.07, F08.09, F18.03, Overlay Symbol), ZN live DOM (F01).
3. Monday RTH: endurance from before 08:30 CT (END-RUN, END-LOSS, BUD-* live), PLL-WATCHLIST / PLL-SCANNER / PLL-ADD, live DOM / tape steps, live alert (F15.04); Schwab gamma steps (group 2); record CME:ESH7 beside ESZ6 for DRAW-ROLLPASTE (F07.03).
4. Kevin when convenient: group 3.
