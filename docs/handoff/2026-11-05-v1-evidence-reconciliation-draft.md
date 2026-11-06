# V1 evidence reconciliation — corrected draft (November 5, 2026)

**Status: corrected after Gatekeeper's reviews of f5694b0 and d34ebdf; unmerged, awaiting independent review of this head and merge.** This report changes no acceptance state, count or approved scope in PROJECT.md. No new checks were run to write it. Nothing in the closure list (section 3) is authorized for execution by this report.

- **Branch:** `docs/v1-evidence-reconciliation`, from `main` ce54458. PR [#155](https://github.com/Double00kevin/TradeDesk/pull/155).
- **Sources:**
  - instructions and scope: [AGENTS](../../AGENTS.md#oct10-reconciled-instructions), [STATUS](../../STATUS.md#oct10-resume), the [V1 milestone](../../PROJECT.md#v1-milestone), [ACCEPTANCE](../ACCEPTANCE.md), the [acceptance status of October 24](2026-10-24-acceptance-status.md) and the handoffs since October 22;
  - the desk PC's saved records (not in git): `runtime\acceptance\`, `runtime\claude-evidence\`, `runtime\desk\server*.log`.
- **Scope:** Rithmic and Schwab only (Kevin, November 3).
- **Last verified install record:** 8b73b70, installed November 5 at 12:49 CT (`runtime\claude-evidence\deploy-main-20261105b\state.json`). This was read from the record, not from a fresh look at the running desk. `main` has since moved to ce54458 (PR #154: docs and a one-line gamma panel change, not installed).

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
2. **Schwab previous close.** The DOM shows Schwab's official close (755.72); the chart shows the daily bar's close (757.12), which can differ by after-hours trading. This is the [documented rule](../LIVE_PROTOCOL.md#schwab-previous-close), so the different numbers are not in themselves wrong. The open question is whether the chart's "prev close" label should say it is the daily bar's close. That would be a labelling question; no calculation defect has been identified.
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
   - history and continuous chart: F06.01, F06.04, F18.03;
   - DOM filter and health: F11.02 (minimum order size), F11.06 (stale; rebuilding when a gap occurs);
   - fractional precision: F01 (ZN's 32nds; ZN coverage unconfirmed).
4. **F20.06 presentation:** the MMs column and hover list (including "N+Q") and the capability information, live in market hours.
5. **Confluence band hover (Watchlist and confluence row; PR #90):** one manual look at the changed hover and member list on a chart with a Confluence band. This is limited to the changed behaviour; the round-4 confluence look and the replay checks stand. The installed build carries PR #90. It isn't recorded which session the look needs, so it needs only a chart where a band is drawn.
6. **Backup into Kevin's chosen folder,** once he names it.
7. **Advisable:** a targeted seek-timing update on engine v22 (no restart, not on the endurance day), with the exact-reopen measurement on the next install that is needed anyway.

Work that doesn't need RTH can run after 15:00 on the endurance day, once the run has finished.

**E. Unresolved correctness or scope questions.**
1. **PR #144's replay misalignment and session-roll double counting, and the silent history timeout.** Do they block V1 for the sizes Kevin uses (section 2f.1)?
2. **The session windows contradict each other.**
   - The [acceptance status](2026-10-24-acceptance-status.md) (group 1) allows any live session for PLL-SEARCH, PLL-CAPS, PLL-MARKET-STATE and the Rithmic minute and tick history steps.
   - [ACCEPTANCE](../ACCEPTANCE.md) marks F06.01 and F06.04 as "Live RTH", and lists F18.03, F17.01 and F17.03 as "live RTH" data.

   The platform-live checks have already been credited on Globex evidence (STATUS, October 25). The history steps (F06.01, F06.04, F18.03) need the two documents reconciled. That is a documentation contradiction to resolve, not a new permission.
3. **The second-monitor pop-out.** PROJECT, the scope authority, names only F19.08's budget and END-RUN parts for V1. STATUS lists a pop-out on the second monitor among "V1 physical checks". This report doesn't add or remove scope; the classification stays open until Kevin or Gatekeeper settles which document changes.
4. **The F20.06 snapshot API response** (section 2d): is it required for acceptance?
5. **Schwab stock requirements beyond F20.06** (for example how the previous close is labelled; section 2f.2) are a separate scope question. F20.06 itself is already in Foundation.

## 4. Known, unresolved, awaiting Kevin, next proposed action

- **Known:** sections 2 and 3 A–C.
- **Unresolved:** section 3 E.
- **Awaiting Kevin:**
  - the folder for the backup;
  - a trading day with Codex computer-use closed for the endurance run;
  - R\|Trader Pro signed in (Allow Plug-ins) and Schwab logged in; logins stay his;
  - his view on E1 and E3.
- **Next proposed action:** Gatekeeper's independent review of this exact head, then the local test gate and merge under the [operating policy](../../AGENTS.md#operating-policy). After that, Kevin chooses the day for D1. Nothing in section 3 is authorized by this report.

## 5. Checks actually run

None. This was read-only:
- the documents and handoffs above;
- `git log`, `git diff` and the reflog;
- the desk PC's saved reports, evidence and logs.

There were no tests, no local gate, no acceptance checks, no runtime API calls, no provider calls, no scheduling, no installs or restarts, and no live desk changes. Gatekeeper's file inspections (the October 30 logs and the November 4 SPY recording) are credited to Gatekeeper.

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
