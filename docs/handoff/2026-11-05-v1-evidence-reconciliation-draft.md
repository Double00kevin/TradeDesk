# V1 evidence reconciliation — corrected draft (November 5, 2026)

**Status (November 6, 2026):**
- **Sections 1–6** came in PR [#155](https://github.com/Double00kevin/TradeDesk/pull/155), merged into `main` as e993162.
  - Gatekeeper reviewed 619d9bd and found nothing further.
  - The local gate on 619d9bd failed on a test whose fixed sample date fell out of the 30-day recording retention on November 6, not on this report ([result](https://github.com/Double00kevin/TradeDesk/pull/155#issuecomment-6686326761)).
  - That test was fixed in PR [#157](https://github.com/Double00kevin/TradeDesk/pull/157) (f3e799c).
  - #155 was then brought up to date with `main` and merged, pinned to 35602ba: its gate passed and a fresh review found nothing. Its documents are identical to 619d9bd.
- **Section 7** (the open questions answered) and the matching ACCEPTANCE and STATUS corrections are in the follow-up PR [#156](https://github.com/Double00kevin/TradeDesk/pull/156), which merges only after its own local gate and independent review.

This report changes no acceptance state, count or approved scope in PROJECT.md. Nothing in the closure list (section 3) is authorized for execution by this report.

- **Branch:** `docs/v1-evidence-reconciliation`, from `main` ce54458. PR [#155](https://github.com/Double00kevin/TradeDesk/pull/155). Follow-up: `docs/v1-open-questions`, PR [#156](https://github.com/Double00kevin/TradeDesk/pull/156).
- **Sources:**
  - instructions and scope: [AGENTS](../../AGENTS.md#oct10-reconciled-instructions), [STATUS](../../STATUS.md#oct10-resume), the [V1 milestone](../../PROJECT.md#v1-milestone), [ACCEPTANCE](../ACCEPTANCE.md), the [acceptance status of October 24](2026-10-24-acceptance-status.md) and the handoffs since October 22;
  - the desk PC's saved records (not in git): `runtime\acceptance\`, `runtime\claude-evidence\`, `runtime\desk\server*.log`.
- **Scope:** Rithmic and Schwab only (Kevin, November 3).
- **Last verified install record:** 8b73b70, installed November 5 at 12:49 CT (`runtime\claude-evidence\deploy-main-20261105b\state.json`). This was read from the record, not from a fresh look at the running desk. On November 5 `main` had moved to ce54458 (PR #154: docs and a one-line gamma panel change, not installed). On November 6 it gained the test-only fix #157 and this report, neither of which needs an install.

**Who does what ([role split](../../AGENTS.md#role-split)).** Claude handles engineering and maintains the authoritative documents. Gatekeeper (Codex / ChatGPT) gives advice, verifies evidence and reviews commits independently. Kevin makes the scope and deployment decisions, does every provider login and does the physical checks.

## 1. Bottom line

- **The one large missing measurement is the full trading-session endurance run on the current build.** It covers the workload, browser, latency and memory measurements, plus END-RUN and END-LOSS.
- **Many earlier passes stand as evidence, each within its limits:**
  - replay chart and DOM checks;
  - seek and reopen budgets;
  - backup mechanics;
  - live platform observations;
  - the October 22 and October 25 live-budget runs;
  - the October 23 endurance run.

  A newer build number does not cancel them. Where later code touches the same behaviour, the table says so.
- **Some evidence exists but was never recorded against its rows.** Examples: the November 2 live DOM, Time & Sales and settlement observations; R|Trader Pro surviving 23 desk restarts; the October 30 hub counters; the Schwab combined-book recording format.
- **Two correctness risks from PR #144 stay open:**
  - a fresh replay's bars can be misaligned with the history;
  - a chart left open across the session roll can count some volume twice.

  Both are modelled or simulated, not seen live. Section 2f covers their relevance to V1 and the other open questions.
- **November 6 (section 7):**
  - **Confirmed in the code:** both risks above, plus the silent history failure. They are confirmed in the code, while their sizes are still the modelled ones.
  - **Which charts:** the two bar-grid problems only affect bar sizes that don't divide the hour. In the chart's menu that is only 4 hours; custom sizes such as 7, 45, 50, 75 and 100 minutes are affected too.
  - **The other questions** (session windows, the pop-out, the snapshot API, the Schwab close labels) are settled from the records.

## 2. Evidence for each V1 requirement

Each row's class matches the closure list in section 3:

- **A** — covered, with evidence;
- **B** — documentation correction only;
- **C** — existing evidence still to be reconciled against the row;
- **D** — genuinely missing observation or measurement;
- **E** — unresolved correctness or scope question.

"Live RTH" means live Rithmic between 08:30 and 15:00 CT ([ACCEPTANCE](../ACCEPTANCE.md)).

### 2a. Live data and history

| Row | Class | Existing evidence (report, result, date, build) | What remains | Effect of later changes |
|---|---|---|---|---|
| F06.01 | D (live step) | Replay checks CH-TIMEBARS, CH-PERIODBARS, CH-HISTWINDOW passed. Day / week / month values passed on the desk October 21 (6ecc2f5). | The live observation: "Intraday history 5 days" loads 5 sessions back on a minute-history chart. | PR #144 (November 3) changed the history bar size requested only for chart sizes that don't divide the hour. On 4 days of real Rithmic ES data, the sizes 2–60 minutes requested on CME's open matched 4,953 bars exactly ([handoff](2026-11-03-custom-chart-sizes.md)). |
| F06.04 | D (live step) | CH-PRECISION passed on the replay. Tick history built in PR #42. | The live minute-history band, its label and the hover source. Rithmic tick history on real data: sessions served, time per session, provenance. | As for F06.01. |
| F10.01 | C (manual step) · D (latency) | Replay checks RP-TAPE, TAPE-NEWEST, FL-TAPE-RAW and FL-TAPE-DETAIL passed. In RTH on November 2 at 09:44 CT (build 54a8761), ES Time & Sales showed 64–82 prints a second with buy/sell side, and the snapshot's last print was 33 ms old ([findings](2026-11-02-monday-findings.md)). Live data-latency history is in section 2b. | Record the November 2 observation against the row. BUD-DATALAT in RTH on the current build comes from the endurance run. | None found. |
| F11.01 | C (manual step) · D (latency) | DOM-BBO and FL-DOM-SPREAD passed on the replay. In RTH on November 2 at 09:44 CT (54a8761), the DOM read "book ready · MBO · spread 1 tick" with 21 levels a side and order counts. On October 30 at 08:17 CT (00db8f2), the DOM header equalled the snapshot, but that was **before the 08:30 open**: a live Globex observation, not an RTH one (`runtime\claude-evidence\deploy-main-20261030\REPORT.md`). | Record November 2 against the row. BUD-DATALAT from the endurance run. | None found. |
| F11.02 | D (live step) | Replay checks FL-DOM-MBP, FL-DOM-MBO and FL-DOM-MINORDER passed: the DOM filters are covered on the replay. | Only the specified live RTH observation: with minimum order size 5, a changed row shows dim until its read answers, then the filtered size. | — |
| F11.05 | A, with a B note | RP-SESSION and FL-DOM-CONTEXT passed on the replay. In RTH on November 2 at 09:44 CT (54a8761), the context line read "vs prior settlement 2026-10-30 7614.00": the right settlement and date on a Monday. The October 30 08:17 CT reading ("prior settlement 2026-10-29 7754.25") was before the open; it supports the value but not the RTH condition. | Note the November 2 evidence on the row. | The November 2 and November 4 previous-close and settlement fixes are Schwab-only; the November 2 note records ES on Rithmic as right. |
| F11.06 | D (live step) | FL-DOM-RECENTER passed on the replay. Stale and rebuilding rules are in the code and tests (PRs #13, #15). | The live RTH "stale" state after 5 s without book updates, and "rebuilding" from a feed gap to the next image. A gap can't be scheduled: it is observed when one occurs. Claude never causes one through a provider action. | — |
| F01 instrument-aware precision | D (live step) | RP-TAPE passed. PL-PRECISION and PL-REGISTRY covered 6J and the other currencies on the replay. | ZN's 32nds on a live DOM. ZN has never been recorded, and ZN's live Rithmic coverage is unconfirmed. Nothing about CBOT is inferred from the COMEX HGZ6 refusal. | — |
| F17.01 | A, re-confirm with D's platform-live run | PL-PICKER passed on the replay. PLL-SEARCH passed October 25 at 18:26 CT in a Globex session, which the acceptance status allows for this check (`platform-live-182641`, code 535632c; the build comes from the git reflog, since the report doesn't record it). | Nothing new. PLL-SEARCH runs in the same platform-live suite as the RTH checks in D. | The shared instrument dialog changed on November 3–4: only a search starting with "/" lists futures and pairs, rows belong to one source, a failed search says so, and a closed picker sends nothing. The re-run shows the Rithmic search still lists exact contracts. |
| F17.03 (Rithmic part) | A, re-confirm with D's platform-live run | FL-DOM-FEATURES passed on the replay. PLL-CAPS passed in the same October 25 run: 15 features, with iceberg and gamma / options marked "limited" and a reason. | Nothing new beyond the same suite run. | The Rithmic row's gamma / options reason changed on November 2. It now says the account delivers CME option quotes on NQ, instead of saying an entitlement is needed. The re-run reads the new reason. |
| F17.04 | D (RTH run) | PLL-ADD passed with CME:NKDZ6 on October 25 in Globex (diagnostic only, because this check needs RTH). CME:ESH7 was added through the desk's own contract on October 27 at 22:16 CT (b6e9b16) and passed. The COMEX:HGZ6 refusal path passed on October 27 at 21:24 CT. Schwab futures, pairs and class shares were added as desk markets on November 3–4. | PLL-ADD in RTH. | — |
| F18.02 (live part) | A | PL-MARKET-STATE passed on the replay. PLL-MARKET-STATE passed October 25 ("ESZ6 open · overnight") in Globex, which the acceptance status allows. | Nothing for V1. The holiday state is outside V1 (Thanksgiving, 2026-11-26). It runs again inside the same suite with no separate requirement. | The only calendar change adds an FX close. |
| F18.03 | D (live step) | PL-ROLLS passed. | The live continuous-chart observation: a continuous ES daily chart with roll marks at 2026-09-10 and 2026-12-10, with back / ratio labels. | — |
| Watchlist and confluence | D (RTH run) | The confluence look passed in round 4 (October 24, b686d8a). PLL-WATCHLIST **failed** October 25 outside RTH because the harness's expected values were wrong (decimals by tick size, FX expiry, a price race). PR #87 fixed those (installed October 26), but the check was never re-run. No later pass found. | PLL-WATCHLIST in RTH. Separately, one manual look at the behaviour PR #90 changed. PLL-WATCHLIST doesn't cover it: `scripts/acceptance/checks/platform.mjs` leaves the Confluence Identifier as a manual look. The look: with the pointer on a Confluence band, the hover names the band and its members by price, first in the bar's tooltip inside the bar's range and alone beside it ([handoff](2026-10-27-fix-confluence-band-hover.md)). The earlier confluence passes stand; only this changed hover is new. | PR #90 (October 27) changed the confluence band hover and its member list. No study value changed. |
| Scanner | D (RTH run) | PL-SCANNER passed on the replay. PLL-SCANNER **failed** October 25 on live-volume races of 1–5 contracts (harness fixed in PR #87; never re-run). | PLL-SCANNER in RTH. | The scanner's Schwab movers were reworked on November 3: they now stream, there are new index, sort and time-window choices, and they were corrected from real data. The scanner's own list handling and status line also changed ("Scan these" never empties the list). The RTH run covers the Rithmic rows. |

### 2b. Stability: budgets, END-RUN and END-LOSS

**Live-budget history, all kept as historical evidence.** The builds below came before later fixes, so these runs are not V1 acceptance on the current build.

| When | Report | Session | Result |
|---|---|---|---|
| October 22, 12:52–13:10 CT | `2026-10-22\budgets-live-125237` | RTH, 18 min | Frame, input, latency and browser-heap budgets **failed**; END-LOSS **passed** (0 recorder failures, 0 heartbeat exits, 0 feed gaps). |
| October 22, 13:14–13:19 CT | `budgets-live-131435` | RTH, 5 min | Frame, input and latency **failed**; hub budget and END-LOSS **passed**. |
| October 22, 15:51–15:58 CT | `budgets-live-155152` | after the close, 7 min | Input and browser heap **passed**; latency **failed** (p95 855 ms) and there were 2 hub stalls; END-LOSS **passed**. |
| October 22, 18:57–19:12 CT | `budgets-live-185701` | Globex, 15 min | Frame, input, browser heap and hub **passed**; latency **failed** (p99 2,000 ms); END-LOSS **passed**. |
| October 23, 08:20–14:51 CT | `2026-10-23\endurance-082024`, build 48bef16 | 6.5 h of RTH | END-LOSS **passed**; hub memory growth **passed**; browser memory growth, hub stalls and browser heap **failed** (fixed afterwards). Frame and input passed on the visible minutes. It started before 08:30 and ended 14:51, so the 14:51–15:00 window is not covered. |
| October 25, 18:27–18:43 CT | `2026-10-25\budgets-live-182743`, code 535632c | Globex, 15 min | 13 passed, 5 skipped, including BUD-DATALAT p95 75 ms / p99 90 ms and END-LOSS. The report is labelled `acceptance: false`: a diagnostic that establishes neither RTH nor full-session acceptance. |
| October 26, from 08:13 CT | `2026-10-26\endurance-081322` | RTH, incomplete | **Failed / incomplete:** the PC ran out of memory (Codex computer-use) at 09:18. Nothing counted. |

**October 30, reconciled by Gatekeeper from the saved 128-line server log and the matching launcher and supervisor records in `runtime\claude-evidence\deploy-main-20261031\`.** These are historical evidence for these specific measures only:

- hub PID 39060 ran from October 30 at 08:14 CT until the October 31 install;
- no supervisor restarts;
- 345,296,757 cumulative recorded lines and zero recorder failures before that install;
- no heartbeat-lost exits and no event-loop stalls in the saved server log.

These counters don't prove that every exchange trade arrived, that the book was continuously covered, or that the current build passes endurance.

| Row | Class | Existing evidence | What remains |
|---|---|---|---|
| F06.07 | D (endurance) | Keyboard, pan, zoom selection and follow passed on the desk October 21 and in the recheck. BUD-INPUT in the runs above. | BUD-INPUT in RTH on the current build, from the endurance run. |
| F15.06 | D (endurance) | BUD-HUB in the runs above. Informal: on October 28 the hub ran 19.9 h, its post-GC peak was 1,100 MB against the 2,048 MB budget, with 0 stalls (STATUS, Desk state). | BUD-HUB over a full RTH session on the current build. |
| F19.08 (budget and END-RUN parts) | D (endurance) | The runs above. | The full RTH endurance run. |
| END-RUN on a full RTH session | D (endurance) | October 23 is historical (different build, and part of the run failed). | The full run, with every budget sampled each minute and memory growth measured from hour 1 to the end. |
| END-LOSS on a full RTH session | D (collected by the same endurance run), with C history | October 22 short runs, October 23 endurance and the October 30 counters, all as above. | The same endurance run collects it. No separate run. |

### 2c. Recovery

| Row | Class | Existing evidence | What remains |
|---|---|---|---|
| One provider owner and controlled transition, desk-restart part | **A** (provider survival and reconnection) | There are **24** install records from October 30 to November 5. **23** of them, from October 31 to November 5, record R\|Trader Pro's process ID before and after the desk stop / start, and Gatekeeper verified those 23: the same ID before and after every time (38552 on October 31, five times; 26796 from November 2 to 5, 18 times). Each also shows a clean shutdown, Rithmic connected afterwards and zero recorder failures reported afterwards (`runtime\claude-evidence\deploy-main-2026*\state.json`). The October 30 record shows Rithmic connected after the restart but has no before/after process field. | No further restart is needed just to repeat this. END-LOSS comes from the endurance run. |
| Durable history and shared events, desk-restart part | A (historical), C | BUD-REOPEN-EXACT passed October 24 (`budgets-reopen-004011`, fd00c95: exact state 0.78 s, delivered 3.4 s). The install records report "replay checkpoints written: 0 of 0": no replay was open, so they don't show an open replay being restored. The installs also don't prove that every restart gap's trades were back-filled: a successful history request, or a back-fill row count (282,803 on October 30), is not proof of complete recovery. The November 5 all-strikes install says it was not checked ([handoff](2026-11-05-schwab-all-strikes.md), "After the install"). | An exact-reopen re-measure goes with the next install that is needed anyway (section 3, D). END-LOSS comes from the endurance run. The rest of this PARTIAL row is outside V1. |
| Backup and recovery | A (mechanics), D (Kevin's folder) | PL-BACKUP passed into a scratch folder (`platform-final-180223`, 787510b), with the manifest verified by a scratch restore. No backup code has changed since. | Kevin names his folder; then `TradeDesk.cmd backup <folder>` prints "verified … n of n hashes equal". |

### 2d. F20.06 — Schwab books combined (in Foundation since October 31)

| Part | Class | Existing evidence | What remains |
|---|---|---|---|
| Combined sizes, order counts, label | A | In RTH on November 2 at 10:36 CT (54a8761), the `schwab\|US:SPY` DOM showed combined bid / ask sizes, `#Ord` counting venues and market makers, and the footer "… Schwab books, NYSE + Nasdaq combined". The chart's resting-liquidity column drew the same levels ([findings](2026-11-02-monday-findings.md)). | — |
| Recording format: makers, both venues, the duplicate tag | A | Gatekeeper inspected `runtime\live-store\2026-11-04\schwab\US_SPY\16.ndjson.gz` directly. The first `QI` record carries both the N and Q venue timestamps and five-element price levels with maker lists; its first bid is 250 shares, from maker entries of 160 and 90. A later record (receive time 1793808010195000) has price 766.14, size 40, count 1, maker `["N+Q","NSDQ",40,39609802000]`. So maker details, both venues and the "N+Q" form added on November 3 (PR #138) all reached the recording. Saved records have eight fields, including the receive time, while the `QI` message itself has seven: that is how recording works, not a format defect. | Nothing. No new recording demonstration is needed. |
| Rendered per-firm breakdown (MMs column, hover list including "N+Q") and the capability information | D | The recording doesn't prove what the screen shows. | A live look in market hours. |
| Snapshot API response with makers / venues | E | Item 4 of the [handoff checklist](2026-10-31-feat-schwab-book-merge.md); not in the row's own text. | Whether it is part of V1 acceptance. |
| Heatmap and TD Regime on Schwab books | A (as documented), no visual claim | The current `regimeUnavailableText` (`src/core/capabilities.mjs`) says the heatmap draws the Schwab book snapshots, and that TD Regime is not available because each one-second snapshot replaces the whole book and restarts the regime. | No new feature and no visual acceptance is claimed here. |

### 2e. V1 part 1: rows already accepted

All accepted evidence stands, including the replay chart and DOM checks, the seek and reopen budgets and the backup mechanics.

**Advisable, and not a blanket re-acceptance:**
- **Seek timing.** The seek and reopen budgets (F15.01, F15.02) were measured on replay engine v16 (fd00c95, October 24). The engine is now v22. Versions 17 and 18 (October 24) added the replay book warm-up, which is extra work on every replay open; versions 19–22 mostly force a one-time rebuild of saved replay state. A targeted seek-timing update is advisable, needs no desk restart and can run outside the endurance day.
- **Exact-reopen timing** needs a desk stop / start. It goes with the next install that is needed anyway, not with an extra restart.
- **Replay correctness.** These rows were checked on v18 (`run-081302`, ff61ccf). The v19–v22 commits state that Rithmic results are unchanged, and the engine-lock test guards that. No re-run is proposed.

### 2f. V1 part 3: no open defect that breaks real use (qualified)

No defect is confirmed open that breaks real use on the chart sizes and paths the accepted evidence covers. That conclusion is qualified while these stay unresolved:

1. **PR #144's documented limits** ([handoff](2026-11-03-custom-chart-sizes.md), "Limits"). The numbers below are modelled or reported limits, not observed live failures. All three are older than PR #144.
   - A fresh replay can put up to about 3.6 % of volume in the wrong bar at 45–240 minutes, and up to about 7 % on small sizes such as 8 minutes. This was simulated.
   - A chart left open across the session roll can count some volume twice on sizes that don't divide a day: 818 extra contracts out of about 178,000 at 75 minutes, and 2,201 at 50 and 100 minutes. This was modelled, not seen.
   - A history request that times out after 5 minutes leaves the chart without history and shows no message.

   **Relevance to V1's "no wrong numbers" rule:** the live path on the sizes 2–60 minutes matched real data exactly, and the replay checks on the October 12 recording passed on standard sizes. The existing evidence doesn't settle whether the replay misalignment can reach the standard sizes, or whether the silent history failure matters for daily use. This is open for Gatekeeper and Kevin to classify. It is not waived.

   **Settled November 6 ([section 7A](#a-replay-and-history-correctness)):**
   - The two bar-grid problems are confirmed in the code. They can't reach sizes that divide the hour, which is every menu size except 4 hours.
   - On the affected sizes they are wrong numbers.
   - The silent history failure is an honest-status gap on every size.
   - All three go into the next engineering batch.
2. **Schwab previous close.** The DOM shows Schwab's official close (755.72); the chart shows the daily bar's close (757.12), which can differ by after-hours trading. This is the [documented rule](../LIVE_PROTOCOL.md#schwab-previous-close), so the different numbers are not in themselves wrong. The open question is whether the chart's "prev close" label should say it is the daily bar's close. That would be a labelling question; no calculation defect has been identified. **Settled November 6 ([section 7E](#e-schwab-previous-close-labels)):** the numbers are right by their definitions, but on a stock both labels mislead. A labelling fix in the Schwab work, not V1.
3. **The November 4 evening Rithmic drop** ([report](2026-11-04-schwab-evening-checks.md)). The desk's source state was recorded as "reconnecting, login timed out" (report and hub log), which matches what was happening. The rendered status chip was not observed separately. The report also records that no message told Kevin that R\|Trader Pro needed signing in; Kevin left that unchanged ("no extras"). Trades were back-filled to within one contract on the 11 markets checked; the order book for that window was lost.

## 3. Smallest remaining V1 closure list (proposed; not authorized for execution)

**A. Already covered, with evidence.**
- Rows: F11.05; F17.01; F17.03 (Rithmic part); F18.02 (live part).
- The desk-restart part of One provider owner (23 install records).
- The historical exact-reopen evidence for Durable history.
- Backup mechanics.
- F20.06: combined sizes, counts, label and recording format.
- Every row accepted before October 25, as recorded in PROJECT.

**B. Documentation corrections only.** Apply at merge, after review.
- Note against their rows: F11.05 (November 2); the manual steps of F10.01 and F11.01 (November 2, RTH); the restart part of One provider owner; F20.06's recording format.
- STATUS's stale installed build: corrected on this branch to the last verified install record.
- The October 25 platform-live and budget reports don't record their build. Since PR #99, readiness reports record both builds; the October 25 build is reconstructed from the reflog.
- The October 24 [acceptance status](2026-10-24-acceptance-status.md) stays dated history (154 of 220 then). The current count is 154 of 221 (STATUS).

**C. Existing evidence still to reconcile against rows.**
- The October 30 hub counters and the October 22 / 23 END-LOSS passes: recorded as history. The endurance run supersedes them for current-build END-LOSS.
- The October 23 endurance results are recorded as history with their failures.

**D. Genuinely missing observations or measurements.**
1. **One full RTH endurance run** on the installed build. Preparation starts about 08:10 CT; the measured coverage must span 08:30–15:00 CT. Codex computer-use must be closed (Kevin's rule) and Rithmic connected.
   - It collects END-RUN, END-LOSS and every budget (BUD-FRAME, BUD-INPUT, BUD-DATALAT, BUD-BHEAP, BUD-HUB), so it closes F06.07, F15.06, the V1 parts of F19.08, the latency parts of F10.01 and F11.01, and END-LOSS for both recovery rows.
   - No other workload runs during it. There is no reason for a separate short budget run.
2. **One platform-live run in RTH** on a different day, since the endurance run covers all of RTH: PLL-WATCHLIST, PLL-SCANNER and PLL-ADD. PLL-SEARCH, PLL-CAPS and PLL-MARKET-STATE run in the same suite at no extra cost.
3. **Live manual steps:**
   - history and continuous chart: F06.01, F06.04, F18.03 (any live session, Globex or RTH: [section 7B](#b-history-check-session-windows));
   - DOM filter and health: F11.02 (minimum order size), F11.06 (stale; rebuilding when a gap occurs);
   - fractional precision: F01 (ZN's 32nds; ZN coverage unconfirmed).
4. **F20.06 presentation:** the MMs column and hover list (including "N+Q") and the capability information, live in market hours.
5. **Confluence band hover (Watchlist and confluence row; PR #90):** one manual look at the changed hover and member list on a chart with a Confluence band. This is limited to the changed behaviour; the round-4 confluence look and the replay checks stand. The installed build carries PR #90. It isn't recorded which session the look needs, so it needs only a chart where a band is drawn.
6. **Backup into Kevin's chosen folder,** once he names it.
7. **Advisable:** a targeted seek-timing update on engine v22 (no restart, not on the endurance day), with the exact-reopen measurement on the next install that is needed anyway.

Work that doesn't need RTH can run after 15:00 on the endurance day, once the run has finished.

**E. Correctness and scope questions — answered November 6 ([section 7](#7-open-questions-answered-november-6-2026)).** The November 5 wording of each question is kept in git history at 619d9bd.
1. **PR #144's two bar-grid problems and the silent history failure:**
   - **Confirmed defects.** On sizes that don't divide the hour (4 hours in the menu, and custom sizes), the grid problems are wrong numbers. The history failure is a missing message on every size.
   - **They don't reach the accepted standard-size evidence.**
   - **Fix:** the next engineering batch ([7A](#a-replay-and-history-correctness)). After it is installed, one new look: a 75-minute chart in a fresh replay and across an evening roll, and a 4-hour chart in a fresh replay.
2. **Session windows:**
   - **Settled from the records.** F06.01, F06.04, F17.01, F17.03, F18.02 (market state) and F18.03 can be observed in any live session (Globex or RTH).
   - **What still needs RTH:** the endurance run, the live budgets, watchlist, scanner, add-instrument and the live DOM / tape steps.
   - **Applied here:** ACCEPTANCE now says this ([7B](#b-history-check-session-windows)).
3. **Second-monitor pop-out:**
   - **Not a V1 item.** PROJECT is the scope authority, and STATUS was out of line with it. The pop-out stays a physical check of F19.05 and F19.08, outside their V1 parts.
   - **Applied here:** STATUS is corrected ([7C](#c-second-monitor-pop-out)).
4. **F20.06 snapshot API:** an implementation checklist item covered by tests, not an acceptance requirement ([7D](#d-f2006-snapshot-api)).
5. **Schwab previous-close labels:**
   - **A labelling inaccuracy on stocks, not a calculation error.** It belongs to the current Schwab work as a small fix, outside V1 and outside F20.06.
   - **Kevin chooses between** labels only, or the official close on the chart too ([7E](#e-schwab-previous-close-labels)).

## 4. Known, unresolved, awaiting Kevin, next proposed action

- **Known:** sections 2 and 3 A–C; section 3 E answered in section 7.
- **Unresolved:** nothing that the records can't settle. Kevin's decisions are listed below.
- **Awaiting Kevin:**
  - the folder for the backup;
  - a trading day with Codex computer-use closed for the endurance run;
  - R\|Trader Pro signed in (Allow Plug-ins) and Schwab logged in; logins stay his;
  - the deployment decision for the chart fix batch (7A) when it is ready;
  - for the Schwab close (7E): labels only, or the official close on the chart too.
- **Next proposed action (November 6):**
  1. Done: the date-driven test was fixed in #157, and #155 merged after a passing gate and a fresh review. This follow-up goes through its own gate and review.
  2. Next: build the 7A chart fix batch.

  Kevin chooses the day for D1. Nothing in section 3 is authorized by this report.

## 5. Checks actually run

None. This was read-only:
- the documents and handoffs above;
- `git log`, `git diff` and the reflog;
- the desk PC's saved reports, evidence and logs.

There were no tests, no local gate, no acceptance checks, no runtime API calls, no provider calls, no scheduling, no installs or restarts, and no live desk changes. Gatekeeper's file inspections (the October 30 logs and the November 4 SPY recording) are credited to Gatekeeper.

**November 6:**
- **The local gate on 619d9bd**, from its own worktree, at 07:45 CT before the open, with no acceptance, endurance or other heavy job running:
  - doc links, typecheck and build passed;
  - 1,732 test cases: 10 failed (the 9 known plus 1 unexpected), 1 skipped;
  - **result: FAIL**; the cause is in section 7.
- **For section 7:** source reads at 619d9bd, which is the installed 8b73b70 plus PR #154's one-line gamma change and these documents.

There were no other tests, no reproduction run, no runtime API or provider calls, no browser, no scheduling, no installs or restarts, and no live desk changes.

## 6. Gatekeeper's corrections applied (review of f5694b0, based on ce54458)

Applied throughout sections 1–4, not appended alongside the old text:

1. **Passes kept with their limits.**
   - F11.02 now credits its replay filter checks; only the live step remains.
   - F18.03 now credits PL-ROLLS; only the live continuous-chart observation remains.
   - The October 22 live-budget runs (two in RTH) and the October 23 endurance run are restored. The draft's "the only live-market harness runs are October 25" is gone.
   - The October 25 diagnostic is described as labelled `acceptance: false`, with BUD-DATALAT passing.
   - October 30 at 08:17 CT is now correctly before the open. November 2 at 09:44 CT carries the RTH settlement and context requirement.
2. **Restart evidence.**
   - The provider survival and reconnection part is credited from the 23 verified records, separated from the 24 install records that include October 30.
   - The claim that every restart gap was back-filled is removed (the all-strikes handoff, "After the install").
   - "0 of 0" checkpoints are not counted as replay restoration; BUD-REOPEN-EXACT is kept.
3. **October 30.** Gatekeeper's full read of the logs is credited for the specific measures; the "awaits a full read" statement is removed. The limits of those counters are stated.
4. **Schwab recording format.** Closed from Gatekeeper's direct look at the November 4 SPY recording. Eight saved fields against a seven-field message is not called a defect. Live presentation and the API are kept separate.
5. **Heatmap and Regime.** Corrected to the current capability text: the heatmap draws the snapshots and TD Regime is unavailable. The "wrong by design" claim is removed.
6. **Risks and scope.**
   - "No confirmed V1-breaking defect" is replaced by a qualified assessment.
   - PR #144's numbers are labelled as modelled or simulated.
   - The previous-close difference is explained by the documented rule.
   - The "join V1" question is removed, since F20.06 is already in Foundation.
   - The November 4 source state is credited.
   - The CBOT-from-COMEX inference is removed.
   - The pop-out conflict is recorded as unresolved; PROJECT stays the scope authority.
7. **Closure list.** Rebuilt as A–E:
   - picker and capability re-confirmations name the changed behaviour, not a line count;
   - no separate market-state repeat;
   - one endurance run collects the budgets and END-LOSS;
   - 08:10 is preparation and 08:30–15:00 is the required coverage;
   - the replay timing update is targeted, and exact reopen goes with a needed install;
   - no rule against unrelated work after the endurance run ends;
   - the session windows are checked against the acceptance documents and the real contradiction is flagged.
8. **Discoverability.**
   - A STATUS link on this branch.
   - The installed build is corrected from the last install record.
   - Historical counts are kept as history.
   - The role split, the open items and the next action are stated.

**Gatekeeper's second review (of d34ebdf).** The main corrections were confirmed. One omission was fixed: the closure list now names the manual look at PR #90's changed confluence band hover and member list (section 2a, Watchlist and confluence; section 3 D5). PLL-WATCHLIST doesn't cover it, the earlier confluence passes stand, and the look is limited to the changed behaviour.

**Gatekeeper's third review (of 619d9bd).** There were no further material findings. That review does not replace test evidence, and the local gate on 619d9bd failed (section 7, "Gate result"). After the test fix (#157), #155 merged pinned to 35602ba, with a passing gate and a fresh review of that commit.

## 7. Open questions answered (November 6, 2026)

**About this section:**
- **Branch:** `docs/v1-open-questions`, from 619d9bd.
- **Method:** read-only, from the code at 619d9bd and the records named below. No reproduction run was needed: the code shows each path, and PR #144 had already simulated the sizes.
- **Evidence labels:**
  - **code**: read in the source;
  - **recorded**: seen on the desk;
  - **modelled**: PR #144's simulated numbers;
  - **unknown**.

### Gate result on 619d9bd (fixed in #157)

**What failed.** One test: `tests/desk-reopen-at-start.test.mjs:106`, "the verified-read cache is kept across a desk restart". It records its sample on the fixed date October 6, 2026 (`tests/helpers/replay-fixtures.mjs:12`), then starts a real desk.

**Why.** On start, the desk deletes recording days older than its 30-day retention (`server/desk/service.mjs:259`, `server/desk/recorder.mjs:229-230`). From November 6 the oldest kept day is October 7, so the sample is deleted before the test opens it: "No recorded data for CME:ESZ6, CME:NQZ6 in the requested range". On November 5 it was kept.

**What it means:**
- It is a test defect, not an application defect, and it has nothing to do with #155's two Markdown files.
- It failed every branch's gate from November 6 until the fix.
- Nothing was added to the known-failures list.

**The fix: PR [#157](https://github.com/Double00kevin/TradeDesk/pull/157), merged as f3e799c, test and benchmark code only.**
- The shared test desk (`deskFor`) keeps recordings for 3,650 days.
- Two benchmark scripts, `reopen-at-start` and `seek-budgets`, keep their fixed-date recordings the same way.
- Its two independent reviews found no other test that starts a desk over fixed-date recordings. That corrects an earlier guess here about four other tests: they either never start a desk or record at the current time.
- One later fix is noted on #157: the offline harness's sample data (`scripts/acceptance/make-fixture.mjs`) is on fixed dates too, and would be deleted only if a desk were started on it.

### A. Replay and history correctness

**The bar rule** ([CHART](../CHART.md) "Time bars"; `src/desk/bars.ts` `bucket` and `historyBars`; `src/core/timebars.mjs`):
- A time bar is aligned to the clock when its size divides the hour.
- Otherwise it counts from the session start the chart was given.

**Which sizes the first two problems can reach:**
- **Never affected:** sizes that divide the hour. That is every size in the chart's menu (`src/desk/panels/chart-panel.ts:58`: 5, 15 and 30 seconds; 1, 2, 3, 5, 10, 15 and 30 minutes; 1 hour) except 4 hours.
- **Affected:** 4 hours, and custom sizes that don't divide the hour (7, 25, 40, 45, 50, 65, 75, 90, 100, 120 minutes…).
- **Accepted evidence is untouched.** The replay acceptance of time bars (CH-TIMEBARS) uses 5-minute bars, which are clock-aligned.

**A1. A fresh replay counts its bars from its first recorded event (code).**
- **How it happens:**
  - A fresh replay's market takes its first recorded event as its session start (`server/desk/service.mjs:1275`, `server/desk/replay-worker.mjs:62`). The first print then sets the real session open (`server/desk/market.mjs` `rollSession`).
  - The chart builds its bar builder from the current session start only in these cases (`src/desk/chart/chart.ts:398`): it is given a new market (`:339`, followed at once by the reset path), its market data is reset (a new snapshot, `:408`), its bar type changes (`:388`, which also asks for history again), or the instrument's tick bands change (`:412`).
  - When the first print changes the session start, the chart only asks for history again (`:413`). That request is skipped, because its key holds the history end, the session open, which hasn't changed (`:496-499`).
  - The seed reaches the chart only when the chart's snapshot comes with no trades yet (`src/desk/store.ts:157`); otherwise the store's own tracker sets the real open from the trades (`:128`). That is the case for a chart open on a fresh replay opened at the start of its range, before its first print.
- **What you see:** on affected sizes, every bar of a chart open on a fresh replay before its first print counts from the first recorded event, not the session open. The offset is (first event − session open) modulo the bar size: seconds for a replay opened at the session start, up to a whole bar for one opened mid-session.
- **Trades are split by their own times** (code), so each bar's volume is exact for the window drawn. But the windows aren't the documented ones, so a fresh replay chart differs from the live chart and from a reopened replay at the same moment.
- **If history arrives before the first print** (code), it is bucketed from the same first-event time (`buildHistory` → `historyBars`). Whole history rows then land in the wrong bar. Modelled in PR #144: up to about 3.6 % of volume at 45–240 minutes, and about 7 % at 8 minutes.
- **After a seek (code):** the seek's snapshot carries trades, so the live bars are rebuilt on the real open. History bars built from the first-event time stay, because the same request is skipped. A bar-type change clears and reloads history, so it corrects both. Not reproduced: the fix below covers every case.
- **Recorded:** none.
- **Class:** confirmed defect. Wrong bar contents against the documented rule on affected sizes, which counts as wrong numbers under V1.

**A2. A chart left open across the session roll (code).**
- **How it happens:**
  - At the roll the hub keeps the market's trades and only moves the session start (`server/desk/market.mjs:333-336`). The browser takes the new start without a reset (`src/desk/store.ts:226`, and its own session tracker at `:128`).
  - The chart asks for history again, ending at the new open, and buckets it from the new start. Its live bars keep the old start.
  - `combine` keeps the history bars that start before the first live bar (`chart.ts:428`). When the two grids differ, the last kept history bar overlaps the first live bar, and the overlap is counted twice.
  - The new session's live bars also stay on the old grid until the chart is reloaded, its bar type is changed or its market data is reset, so a chart left open doesn't match a freshly opened one.
- **When the grids differ:**
  - On sizes that don't divide a day (7, 25, 50, 65, 75, 100 minutes…): at every roll.
  - On sizes that divide a day (45, 90 minutes, 4 hours…): only when the time between two session opens isn't a whole number of days. An example is a weekend that crosses a daylight-saving change (a 23- or 25-hour day). This case comes from reading the code; it was not modelled.
- **Modelled in PR #144:** 818 extra contracts of about 178,000 at 75 minutes, and 2,201 at 50 and 100 minutes.
- **Recorded:** none.
- **How often:** the desk runs for days and Kevin's charts stay open through the 17:00 CT roll, so on the affected sizes it happens every evening.
- **Class:** confirmed defect (one bar's volume counted twice; bar windows that don't match a fresh chart) on the affected sizes.

**A3. A failed history request says nothing (code).**
- **The timeout:** a chart's history request has a 300-second limit (`src/desk/panels/chart-panel.ts:183`), and the hub's has the same (`server/desk/service.mjs:765`).
- **On a timeout or any error,** the chart only marks history as settled ("history optional", `chart.ts:515`). It shows no message, while tick history in the same file does ("tick history unavailable: …", `:573`).
- **A provider refusal** on a bars request is passed on as a normal reply with whatever rows came (`server/desk/service.mjs:525` resolves `bars` even with a non-zero rp).
- **A short reply** is never compared with the window asked for.
- **Scope:** every size, both feeds.
- **How often a request reaches 300 seconds:** not measured. PR #144 notes that a 7-minute Rithmic chart at 60 days asks for the same 1-minute rows as a 1-minute chart.
- **Recorded:** none in the reports read.
- **Class:** honest-status defect: the chart can't tell "no history" from "history failed".
  - It isn't a wrong number by itself. But readings over several days then rest on less data without saying so: the previous-close line does say "not loaded", and composite profiles say where the loaded data starts.
  - F06.01's own live step (5 days load) would show it.

**Not a defect, but the documentation should say it.** Earlier sessions' bars follow one grid counted from the current session's start. On sizes that don't divide a day, and on sizes that divide the day but not the hour (for example 40, 45, 90 or 120 minutes, or 4 hours) for sessions before a daylight-saving change, an earlier session's first bar may therefore not start at its own open. Each bar's contents are exact for its window, and the per-session studies already report a history bar that crosses an open. [CHART](../CHART.md) says "aligned to the session open" without saying which open. One sentence in the fix batch.

**Smallest justified fix (one batch, not built):**
1. **Rebuild on a new session start.** When a chart's session start changes, rebuild the live bars and re-bucket the kept history rows from the new start (`chart.ts` `syncData`), only for sizes that count from the session start. This fixes A1 and both parts of A2, and a chart left open then matches a freshly opened one.
2. **No overlap at the seam.** `combine` keeps only history bars that end at or before the first live bar's start.
3. **Say when history failed.**
   - A note on the chart when history fails ("minute history failed: timeout after 300 s"), is refused ("refused (rp N)"), or starts later than asked.
   - The hub passes the rp along with the rows.
4. **Tests:** independent expected bars for 75 minutes and 4 hours:
   - a fresh replay whose first event is at 17:00:27, with history arriving before and after the first print;
   - a weekday roll and a daylight-saving weekend roll;
   - the three notes;
   - sizes that divide the hour unchanged.

It touches chart market-data correctness, so it is handled as high-risk: an independent review, then Kevin's wave-level deployment decision.

### B. History-check session windows

**The records:**
- **[ACCEPTANCE](../ACCEPTANCE.md)** came with the harness (October 22, 715f274). It defined *live RTH* as a data source and listed F06.04, F17.01, F17.03, F18.02 and F18.03 under it; F06.01 joined them on October 22 (dd4ce85, 21:11 CT).
- **The [acceptance status](2026-10-24-acceptance-status.md)** (October 24, 1240eae) split them:
  - platform-live search, capabilities and market state, and the Rithmic minute and tick history, "work on any live session";
  - watchlist, scanner, add-instrument, the live DOM / tape steps and the live budgets need RTH.
- **STATUS (October 25)** credited PLL-SEARCH, PLL-CAPS and PLL-MARKET-STATE on Globex evidence. This reconciliation and Gatekeeper's reviews kept that credit.
- **Neither wording is a decision of Kevin's.** PROJECT, the scope authority, sets no hours for these rows. V1 asks for them "accepted on the current build", and asks for RTH only for END-RUN and END-LOSS ("on a full RTH session").

**Conclusion (no escalation needed):**
- **Any live session, Globex or RTH:**
  - F06.01: 5 days of history. The request ends at the session open and returns whole past sessions, the same at any hour.
  - F06.04: the minute-history band before the trades needs only prints arriving; tick history covers earlier sessions.
  - F18.03: the continuous chart's daily rows.
  - F17.01 and F17.03: contract search and capability reasons.
  - F18.02: PLL-MARKET-STATE, already credited.
- **Needs RTH, and why:**
  - END-RUN, END-LOSS and the live budgets: V1 names a full RTH session, and the budgets are written for RTH load.
  - PLL-WATCHLIST, PLL-SCANNER and PLL-ADD: the harness is written for RTH (`scripts/acceptance/checks/platform.mjs` header). The October 25 overnight run failed watchlist and scanner, and its add-instrument pass is only diagnostic.
  - The live DOM / tape steps of F10.01, F11.01, F11.02 and F11.06: ACCEPTANCE says "Live RTH only", because they judge behaviour under RTH activity.
  - F11.05's dated settlement: already observed in RTH on November 2.

**Applied on this branch:**
- The change is made in `scripts/acceptance/matrix.mjs`, the single source of ACCEPTANCE, and the document is regenerated from it (`node scripts/acceptance/matrix.mjs --write`). What changes: the data labels, the Data definition (*live session*), ACCEPTANCE's header sentence ("a live session (RTH where the step needs it)") and two manual-step openings. No check, ID or pass rule changes.
- In [ACCEPTANCE](../ACCEPTANCE.md), *live session* is defined beside *live RTH*. F06.01, F06.04, F17.01, F17.03, F18.02 and F18.03 now name it in their data column, and F06.01 and F06.04 in their manual steps.
- No step that needs RTH changed, and no acceptance state changed.
- Closure item D3's history steps can therefore run in an evening Globex session.

### C. Second-monitor pop-out

- **PROJECT's [V1 milestone](../../PROJECT.md#v1-milestone)** (October 25, c53915a) names only F19.08's budget and END-RUN parts. F19.05 isn't in V1's list.
- **STATUS didn't match it.** The same commit wrote STATUS's "V1 physical checks: … one pop-out on the second monitor (F19.05, F19.08)" and "Kevin's two V1 physical items".
- **PROJECT is the authority** ([AGENTS](../../AGENTS.md#oct10-reconciled-instructions)). The pop-out remains a requirement of rows F19.05 and F19.08, outside their V1 parts, and stays a physical check of Kevin's. It is kept in scope, just not counted as a V1 item.
- **The endurance workload** already includes three pop-out windows. Which monitor they sit on is not one of its budgets.
- **Applied on this branch:** STATUS now names one V1 physical item (the backup folder) and lists the pop-out under those rows' remaining physical checks. No scope is added or removed.

### D. F20.06 snapshot API

- **F20.06's acceptance contract has two parts:**
  - PROJECT's row: the sums equal the per-exchange snapshots; old recordings replay unchanged; the label never implies the whole market; the recording cost is stated before install;
  - ACCEPTANCE's F20.06 line: Schwab, RTH; the SPY DOM sums both books; makers on hover; the information names both book services; an exact duplicate quote counts once; makers recorded; honest label.
- **The snapshot API's makers and venues** appear in the build's handoff ([what changed and its checklist](2026-10-31-feat-schwab-book-merge.md)) and in the field reference ([SNAPSHOT_API](../SNAPSHOT_API.md), book section), not in PROJECT's or ACCEPTANCE's acceptance wording. Checking them is a check that the build works, covered by `tests/desk-schwab-book-makers.test.mjs`. **It is not an acceptance requirement, and this report doesn't make it one.**
- **The rest of the contract:**
  - recording cost: stated before the October 31 install (about 1.5 GB a month);
  - recording format: closed (section 2d);
  - old recordings unchanged: rests on the engine-lock test and the replay checks (section 2e).
- **What remains for F20.06** is closure item D4 alone.

### E. Schwab previous-close labels

**What the numbers are** ([LIVE_PROTOCOL](../LIVE_PROTOCOL.md#schwab-previous-close); `server/desk/schwab.mjs` `resolvePreviousClose`; `src/desk/dom.ts:182`; `src/desk/chart/series.ts` `prevSessionCloseFrom`; `chart.ts:3762`):
- **The DOM** shows the first value dated the previous trading day, in this order: Schwab's previous close from price history, the quote's close (both Schwab's official close), then the daily bar's close (which can include after-hours trading). With none dated that day it falls back to the last trade of the previous session in the loaded trades (`resolvePreviousClose`, `server/desk/schwab.mjs:225-231`; `instrumentContext`, `src/desk/dom.ts`). Usually it is the official close (755.72 on November 2).
- **The chart** shows the last bar of the previous session. For a US stock that session runs to 20:00 ET, so the number is the after-hours last trade. On November 2: 755.72 and 757.12.

**What the labels say:**
- **The DOM says "prior settlement <date>".** "Settlement" is a futures word, and the label doesn't say which of the three closes it is.
- **The chart says "vs prev close 757.12 (10-30)".** On a stock, "previous close" normally means the official close, which this number isn't.
- **The DOM's "Chg cls" column** says "prior settlement or the previous session's last trade".
- **On futures both labels are accurate:** settlement against last trade.

**Conclusion:**
- **Not a calculation error.** Each number is right by its documented definition, but on stocks the labels don't tell the two apart.
- **Class:** a labelling inaccuracy (honest labels).
- **Scope:** it isn't part of F20.06, and V1's F11.05 check is on Rithmic. It belongs to the current Schwab work (Kevin, November 3: the Schwab APIs fully used, starting with confirmed defects) as a small fix. It is not a V1 blocker and not a stock enhancement.
- **Kevin's choice:** labels only, or the chart's stock reference switched to the official close too, as the November 2 findings (item 16) proposed. Switching is a behaviour change, so it is his call.
- **Smallest fix (labels only):** on US stocks, the DOM's label follows the value's source: "official close <date> (Schwab)" for the history or quote close, "daily bar close <date>" for the daily bar, and "last trade of the previous session" for the fallback. The chart says "vs previous session's last <price> (<date>, incl. after-hours)". This is not text alone: today the history close and the daily-bar close reach the hub with the same flag (`server/desk/schwab.mjs:1249`, only the quote's close is marked differently), and the hub keeps only the value and its date (`server/desk/market.mjs:194`). So the value's source has to be carried on the `SP` line and through the hub's stats to the DOM. Still a small change: three files carry the source (`schwab.mjs`, `market.mjs`, `dom.ts`), and the chart's label is reworded in a fourth (`src/desk/chart/chart.ts:3762`).

### Summary

| Item | Class | Where it goes |
|---|---|---|
| A1, A2 (affected sizes) | Confirmed defect: wrong numbers | Chart fix batch (high-risk) |
| A3 (every size) | Confirmed defect: no message when history fails | The same batch |
| Earlier sessions' grid (sizes that don't divide a day; sizes that divide a day but not the hour, across a daylight-saving change) | Documentation clarification | The same batch (one sentence in CHART) |
| B | Documentation inconsistency | Fixed on this branch (ACCEPTANCE) |
| C | Documentation inconsistency | Fixed on this branch (STATUS) |
| D | Not a requirement | Nothing to do |
| E | Labelling inaccuracy | Schwab work, after Kevin's choice |
| Gate failure | Test defect (date-driven) | Fixed in #157 |

**Decisions only Kevin can make:**
- the deployment decision for the chart fix batch;
- E: labels only, or the official close on the chart too.

The standing items (backup folder, endurance day with Codex closed, logins) are unchanged. None of A–D needs a scope decision from Kevin.

**Smallest next engineering work, in order:**
1. **Done:** the date-driven test (#157), then #155's merge.
2. **The chart fix batch** (7A).
3. **The E label fix,** after Kevin's choice.

**Remaining acceptance work, completed checks credited:**
- **The closure list stands as section 3 D,** with D3's history steps on any live session.
- **New, only because the fix changes behaviour:** after the chart fix batch is installed, one look at a 75-minute and a 4-hour chart in a fresh replay, and at the 75-minute chart across an evening roll. A 4-hour chart is on the same grid at a weekday roll; only a daylight-saving weekend tests it there, so the fix's tests cover that case.
- **Standard-size acceptance stands:** those sizes can't be affected.
