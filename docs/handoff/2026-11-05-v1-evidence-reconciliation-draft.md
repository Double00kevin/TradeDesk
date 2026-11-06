# V1 evidence reconciliation — DRAFT for Gatekeeper review (November 5, 2026)

**Status: DRAFT.** This is not the final V1 closure list. It changes no row state, count or plan in PROJECT.md or STATUS.md. Gatekeeper's corrections go into section 6 and are applied before anything here is treated as final or any acceptance state changes. Nothing in section 5 has been executed: no tests, checks, scheduling, deployments, restarts or live desk changes.

Branch `docs/v1-evidence-reconciliation` (from `main` ce54458). Read-only reconciliation done on November 5, 2026 against: [AGENTS](../../AGENTS.md#oct10-reconciled-instructions), [STATUS](../../STATUS.md#oct10-resume), the [V1 milestone](../../PROJECT.md#v1-milestone), [ACCEPTANCE](../ACCEPTANCE.md), the [acceptance status](2026-10-24-acceptance-status.md), the handoffs since October 25, and the desk PC's evidence folders (`runtime\acceptance\`, `runtime\claude-evidence\`, `runtime\desk\server*.log`; not in git). Scope: Rithmic and Schwab only (Kevin, November 3).

**Installed build at the time of writing:** 8b73b70 (installed 12:49 CT, November 5; `deploy-main-20261105b`). `main` is at ce54458 (PR #154: docs plus a one-line gamma panel change, not installed).

## 1. Bottom line

- Gatekeeper's audit stands on its main point: **no full-session endurance run has passed** on any build. END-RUN and the market-hours budgets are the one large missing measurement.
- **No harness acceptance report exists after October 29.** The only live-market harness runs are October 25 (`platform-live-172317`, `platform-live-182641`, `budgets-live-182743`), all on code 535632c (live checkout 6df0849, docs only after 535632c; the reports themselves do not record the build — reconstructed from the reflog).
- Some evidence exists but is **not filed against its rows** (section 3): the desk-restart part of the two recovery rows (23 guarded installs), the F11.05 live context line, and the manual live DOM / Time & Sales steps of F10.01 / F11.01.
- One full-RTH END-LOSS question may be answerable **from existing records** (the hub that ran through October 30), without a new run.

## 2. Each V1 requirement

Status: **Covered** = enough evidence exists · **Covered, older build** = passed, but later code touches the same path · **Partly** = some named parts shown · **Unclear** = existing records may settle it · **New check** = genuinely needs a new check · **Kevin** = only Kevin can do it.

### 2a. Live data and history

| Row | Status | Existing evidence (report, result, date, build) | What is missing and why it matters | Later changes |
|---|---|---|---|---|
| F06.01 | New check (live part) | Day / week / month values PASS on the desk October 21 (6ecc2f5); CH-TIMEBARS PASS October 22 (replay) | Live Rithmic minute history loading 5 days on a minute-history chart: never seen. It is the history Kevin opens every day. | PR #144 (November 3) changed the history bar size requested only for chart sizes that do not divide the hour (45, 75 min); standard sizes unchanged, earlier evidence stands. |
| F06.04 | New check (live part) | Built (PR #42); offline and replay checks | Live minute-history band label and hover source; Rithmic tick history: sessions served, time per session, provenance on real data. | As F06.01. |
| F10.01 | Partly | Manual step: November 2, 09:44 CT on 54a8761, ES Time & Sales 64–82 prints a second with aggressor side, snapshot's last print 33 ms old ([findings](2026-11-02-monday-findings.md)). BUD-DATALAT: PASS p95 75 ms in the 15-minute Globex diagnostic, October 25, 535632c (`budgets-live-182743`, labelled diagnostic, not acceptance). | BUD-DATALAT under RTH load. The endurance run measures it; no separate check. | None found. |
| F11.01 | Partly | Manual step: November 2 (same session), DOM "book ready · MBO · spread 1 tick", 21 levels a side with order counts. October 30, 08:17 CT on 00db8f2: DOM header equal to the snapshot (`runtime\claude-evidence\deploy-main-20261030\REPORT.md`). DOM-BBO PASS October 22. | BUD-DATALAT under RTH load (endurance). | None found. |
| F11.02 | New check | Offline tests only | Minimum order size 5 on a live MBO book: a changed row dim until its read answers, then the filtered size. A few minutes in a busy session. | — |
| F11.05 | **Covered** — documentation gap | October 30, 08:17 CT on 00db8f2: DOM "prior settlement 2026-10-29 7754.25" = snapshot settle 7754.25 (20261029), in RTH. November 2, 09:44 CT on 54a8761: "vs prior settlement 2026-10-30 7614.00", the right date on a Monday. RP-SESSION PASS October 22. | Only the row note. | The previous-close / settlement fixes of November 2 and 4 are Schwab-only; the November 2 note says ES on Rithmic is right. |
| F11.06 | New check | Offline and replay only (PR #15 rebuild rules, engine v11) | Live "stale" after 5 s without book updates (easy on a quiet market); live "rebuilding" needs a real feed gap. | — |
| F01 instrument-aware precision | New check | RP-TAPE PASS October 22; PL-PRECISION covered 6J and the other currencies on the replay | ZN's 32nds on a live DOM. ZN has never been recorded (no ZN folder in the live store). **Possible blocker:** the account's CBOT depth entitlement is not known (COMEX HGZ6 depth was refused October 25 and 27). | — |
| F17.01 | Covered, older build | PLL-SEARCH PASS October 25, 18:26 CT (`platform-live-182641`, 535632c): "Front Month for NQ - NQZ6.CME" first | A seconds-long re-confirmation on the installed build. | **Touches it:** the instrument dialog (`src/desk/context.ts`) changed November 3–4 for Schwab futures, pairs and class shares ("rows belong to one source", "a closed picker sends nothing"). |
| F17.03 (Rithmic part) | Covered, older build | PLL-CAPS PASS, same run: 15 features, iceberg and gamma / options "limited" with reasons | A seconds-long re-confirmation. | **Touches it:** `src/core/capabilities.mjs` +94 lines (Monday batch, Schwab batches, capability wording). |
| F17.04 | Partly | PLL-ADD PASS with CME:NKDZ6, October 25 Globex (diagnostic only because the matrix says RTH); CME:ESH7 added October 27, 22:16 CT on b6e9b16, subscribed in 0.03 s, book and tape ready (PASS); COMEX:HGZ6 refusal path PASS October 27, 21:24 CT; Schwab futures, pairs and class shares added as desk markets November 3–4 | Only the RTH condition. It runs inside the same short platform-live run as the watchlist and scanner at no extra cost. | — |
| F18.02 (live part) | Covered for the named part | PLL-MARKET-STATE PASS October 25 ("ESZ6 open · overnight") | Gatekeeper's point holds: one live state seen. Pre-open / closed / halted were not seen live; the holiday state is outside V1 (Thanksgiving, 2026-11-26). A re-run inside RTH shows "open". | `src/core/calendar.mjs` changed only to add an FX close; Rithmic not affected. |
| F18.03 | New check | Built (PRs #13, #15, #16) | Continuous ES daily chart, roll marks at 2026-09-10 and 2026-12-10 with back / ratio labels. Any live session. | — |
| Watchlist and confluence | New check | PLL-WATCHLIST **FAIL** October 25 outside RTH: the harness's own expected values were wrong (decimals by tick size, FX expiry, a price race); PR #87 fixed them (installed October 26). **Never re-run.** Confluence look PASS, round 4, October 24 (b686d8a). No later proof found. | A passing PLL-WATCHLIST in RTH. | Confluence band hover changed (PR #90). |
| Scanner | New check | PLL-SCANNER **FAIL** October 25: 1–5 contract live-volume races (fixed in the harness by PR #87; never re-run). PL-SCANNER PASS on the replay. | A passing PLL-SCANNER in RTH. | **Touches it:** `src/desk/panels/scanner-panels.ts` changed November 3 (Schwab movers from real data). |

### 2b. Stability

| Row | Status | Existing evidence | What is missing and why it matters |
|---|---|---|---|
| F06.07 | Partly | Keyboard, pan, zoom selection, follow PASS on the desk October 21 and recheck. BUD-INPUT PASS p95 16 ms in the October 25 diagnostic. | BUD-INPUT under RTH load (endurance). |
| F15.06 | Partly | BUD-HUB PASS in the October 25 diagnostic (post-GC heap ≤ 203 MB, 0 stalls). Informal: October 28, hub ran 19.9 h, post-GC peak 1,100 MB against the 2,048 MB budget, 0 stalls (STATUS Desk state). | BUD-HUB over a full RTH session (endurance). |
| F19.08 (budget and END-RUN parts) | **Missing measurement** | October 26 endurance FAILED / INCOMPLETE (system memory exhaustion by Codex computer-use at 09:18 CT; `runtime\acceptance\2026-10-26\endurance-081322`). October 23 endurance on 48bef16 predates the fixes. Only the 15-minute diagnostic since. | The full RTH endurance run. |
| END-RUN on a full RTH session | **Missing measurement** | None | 6.5 h of every budget sampled each minute and memory growth from hour 1 to the end. Nothing else substitutes. |
| END-LOSS on a full RTH session | Unclear — records may settle it | Gatekeeper's "short historical END-LOSS pass" is the 15-minute Globex diagnostic of October 25, and it does not establish full-session coverage. Possible existing evidence: hub pid 39060 ran from 08:14 CT October 30 to 09:42 CT October 31 (uptime 91,689 s) on 00db8f2, through the whole Friday RTH, with recorder 345,296,757 lines and **0 failures**; its log copy (`runtime\claude-evidence\deploy-main-20261031\before-server.log`, 128 lines) has no heartbeat line. | A full read of that hub's logs (the copy is short; the Rithmic drop on Saturday 07:58 CT is not in it) to decide whether "zero recorder failures and zero heartbeat-lost bridge exits" held for October 30 RTH. Later recorder changes are Schwab folder naming (November 3–4) and the engine v19 back-fill rule (its commit states Rithmic merges are byte-identical). |

### 2c. Recovery

| Row | Status | Existing evidence | What is missing |
|---|---|---|---|
| Durable history and shared events (END-LOSS and desk-restart parts) | Partly | BUD-REOPEN-EXACT PASS October 24 (`budgets-reopen-004011`, fd00c95; exact 0.78 s state / 3.4 s delivered). Restart: 24 guarded installs October 30 – November 5, each "stopped cleanly … recorder closed", healthy within ~10 s, recorder 0 failures; recording gaps 8.7–13.1 s per instrument with the restarted tape back-filled from history (October 30 report: 282,803 history rows). | The END-LOSS part (2b). The rest of this PARTIAL row (as-of corrections, deduplication, power-loss / multiwriter) is outside V1. |
| One provider owner and controlled transition (END-LOSS and desk-restart parts) | **Desk-restart part covered** — documentation gap | 23 guarded installs October 31 – November 5 record R\|Trader Pro's process before and after the desk stop / start: the same process every time (pid 38552 on October 31 ×5; 26796 on November 2–5 ×18), Rithmic "connected" again within about 9 s, no login by Kevin (`runtime\claude-evidence\deploy-main-2026*\state.json`). Several in RTH: November 2 13:13 CT, November 3 10:23 / 11:26 / 13:05 / 13:26 / 14:31 CT, November 4 09:30 / 12:16 CT, November 5 11:05 / 12:49 CT. | The END-LOSS part (2b). |
| Backup and recovery | Kevin | PL-BACKUP PASS into a scratch folder (`platform-final-180223`, 787510b): manifest verified by a scratch restore. No backup code changed since (only supervisor and credential-helper one-liners). | Kevin names his backup folder; then `TradeDesk.cmd backup <folder>` prints "verified … n of n hashes equal". |

### 2d. Added to Foundation (Kevin, October 31)

| Row | Status | Existing evidence | What is missing | Later changes |
|---|---|---|---|---|
| F20.06 Schwab books combined | Partly | November 2, 10:36 CT on 54a8761, `schwab\|US:SPY` DOM: combined bid / ask sizes, `#Ord` counting venues and market makers, footer "… Schwab books, NYSE + Nasdaq combined", the chart's resting-liquidity column drew the same levels ([findings](2026-11-02-monday-findings.md)). November 2 desk checklist on 6fb1eff: SPY DOM prior settlement dated right. | Against the [book-merge handoff's §8 checklist](2026-10-31-feat-schwab-book-merge.md): not seen — the capability row (1), the MMs column and its hover list (2), the snapshot's `makers` / `venues` (4), the `QI` recording format and the day's file size (5), the log and heap (6). Items 4–6 can be settled read-only from existing recordings and logs; the hover needs a minute in market hours. Item 3's "the heatmap draws the merged book" is wrong by design (finding 12: one-second snapshots do not feed the heatmap; the panel now says so) — a checklist correction, not a defect. | **Touches it:** PR #138 (November 3) counts an exact duplicate quote once and tags it "N+Q" in the hover (0.11 % of shown shares in the sampled hour); not looked at since. |

### 2e. V1 part 1 — rows already accepted

The accepted rows stand. Two later changes are worth stating:

- **Seek and reopen budgets** (F15.01, F15.02, BUD-SEEK-*, BUD-REOPEN-*) were measured on replay engine **v16** (fd00c95, October 24). The engine is now **v22**: v17 / v18 (October 24) added the replay book warm-up, which adds work to every replay open; v19 (back-fill rule, October 30), v20 (second stock feed removed), v21 (Schwab futures tick) and v22 (Schwab pairs) mainly force a one-time rebuild of saved replay state. Timings were not re-measured. Advisable, not a re-acceptance.
- **Replay correctness rows** were checked on v18 (`run-081302`, ff61ccf). The v19–v22 commits state Rithmic results are unchanged, guarded by the engine-lock test; no re-run is needed unless Gatekeeper wants one.

### 2f. V1 part 3 — no open defect that breaks real use

No confirmed V1-breaking defect is open. Candidates for Kevin and Gatekeeper to classify:

- **PR #144 known limits on chart sizes that do not divide the hour** ([handoff](2026-11-03-custom-chart-sizes.md)): a fresh replay can be off by up to about 3.6 % of volume; a chart left open across a session roll can count some volume twice (modelled, not seen). Wrong numbers on non-standard sizes only.
- **Two previous-close values on a Schwab stock** (DOM 755.72, chart 757.12; finding 16). Stocks are outside the written V1 definition, though Kevin trades stocks and futures equally.
- **NQ option boards on Rithmic started by an unidentified watcher** (finding 3): housekeeping, not a wrong number.
- **November 4 evening Rithmic drop** (login timeouts about 16:25–17:35 CT; [report](2026-11-04-schwab-evening-checks.md)): trades back-filled to at most one contract short, the order book for that window lost. Whether the source chip told the truth during it was not recorded — that is V1's "false source-health state" test. Provider-side drops in the evening close are expected (Kevin, November 5).

## 3. Three kinds of gap

**Documentation gaps (no test needed):**
- Evidence not filed against its rows: F11.05; the manual steps of F10.01 and F11.01; the desk-restart part of One provider owner; the restart part of Durable history; the F17.04 add evidence.
- The October 25 platform-live and budget reports do not record the build SHA (readiness reports record both SHAs since PR #99).
- STATUS lists two V1 physical items for Kevin (the backup folder and a second-monitor pop-out); PROJECT's V1 names only the budget and END-RUN parts of F19.08. One of them should change after Gatekeeper's view.
- STATUS's Wave 2 line names c65f6d2 as the installed build; 8b73b70 is installed.
- The [acceptance status](2026-10-24-acceptance-status.md) is dated October 24 and counts out of 220; the count is 154 of 221 (F20.06 added).
- The F20.06 handoff's checklist item 3 (heatmap) contradicts the by-design behaviour.

**Possible product defects:** section 2f.

**Missing measurements:** END-RUN and every market-hours budget (2b); seek and reopen timings on engine v22 (2e, advisable).

## 4. Genuinely missing checks (the whole list)

1. Full RTH endurance run: END-RUN, END-LOSS, BUD-FRAME / BUD-INPUT / BUD-DATALAT / BUD-BHEAP / BUD-HUB. Closes F06.07, F15.06, the V1 parts of F19.08, the latency parts of F10.01 / F11.01, and END-LOSS for both recovery rows (unless the October 30 records settle END-LOSS first).
2. PLL-WATCHLIST and PLL-SCANNER in RTH (never passed).
3. Live manual steps: F06.01, F06.04, F18.03, F01 (ZN), F11.02, F11.06.
4. F20.06: the hover after PR #138 in market hours (items 4–6 first from existing files).
5. Kevin: the backup folder (and the pop-out if it stays in V1).

Re-confirmations on the installed build, not new requirements: PLL-SEARCH, PLL-CAPS, PLL-MARKET-STATE (code touched since), PLL-ADD in RTH. They run inside item 2's run at no extra cost.

## 5. Proposed closure list — NOT executed, pending Gatekeeper

0. **Paperwork, no checks:** file the existing evidence in section 2 against its rows; read the October 30 hub logs in full for END-LOSS; settle F20.06 items 4–6 from existing recordings and logs; align STATUS and PROJECT on the pop-out; correct the installed build in STATUS.
1. **Decisions for Kevin and Gatekeeper:** may the history steps (F06.01, F06.04, F18.03) run in any live session rather than RTH; may F11.06 "rebuilding" rest on the replay proof unless a real gap occurs; F01's fallback if CBOT depth is not entitled; do the PR #144 limits block V1; can END-LOSS be accepted from the October 30 records; do Schwab stock items join V1 beyond F20.06.
2. **Kevin:** name the backup folder; the pop-out if it stays in V1.
3. **One short live session (Globex evening is enough):** F06.01, F06.04, F18.03, F01, F11.06 "stale".
4. **One RTH session, not on the endurance day:** the platform-live run (about 2 minutes: PLL-WATCHLIST, PLL-SCANNER, PLL-ADD, with PLL-SEARCH / PLL-CAPS / PLL-MARKET-STATE re-confirmed), then F11.02 and the F20.06 hover by hand.
5. **One full RTH endurance run, 08:10–15:00 CT,** with Codex computer-use closed (Kevin's rule) and Rithmic connected.
6. **Advisable, no market needed, not on the endurance day:** seek and reopen budgets on engine v22.
7. **Wave 3:** fix only what fails, re-run only the affected checks, declare V1 with an evidence table.

Steps 4 and 5 cannot share a day: the endurance run must cover 08:30–15:00 CT and only one heavy job runs at a time.

## 6. Gatekeeper's corrections

*(To be filled from Gatekeeper's review. Each correction is applied to sections 2–5, and this section records what changed and why. Until then this list is a draft and no PROJECT acceptance state changes.)*

## Checks actually run

None. Read-only: the documents above, `git log` / `git diff` / the reflog, and the desk PC's report, evidence and log files. No tests, no acceptance checks, no local gate, no scheduling, no installs or restarts, nothing on the live desk.

## Limits

- The October 30 END-LOSS indication rests on hub counters and a 128-line log copy, not a full log read.
- The build of the October 25 runs is reconstructed from the reflog.
- Whether the account is entitled to CBOT depth (F01 / ZN) was not checked.
