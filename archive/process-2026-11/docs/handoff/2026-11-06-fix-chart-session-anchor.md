# November 6, 2026 — Chart bars count from the right start, history meets the tape once, history problems are said (`fix/chart-session-anchor`)

Kevin, November 6: "Build only the 7A chart correctness batch described in the merged reconciliation", with focused independent expected-value tests, the overlap fix keeping volume correct and missing coverage said. Development and testing only. **Not installed. It touches chart market-data correctness and one hub line, so it is high-risk: it waits for Kevin's wave-level deployment decision.**

The three problems are described in the [V1 reconciliation, section 7A](2026-11-05-v1-evidence-reconciliation-draft.md#a-replay-and-history-correctness).

## What you see after it is installed

**Bar sizes that don't divide the hour** (4 hours in the menu; custom sizes such as 7, 45, 50, 75 and 100 minutes):
- **A fresh replay** counts its bars from the session open, not from its first recorded event. That applies to the live bars and to the history loaded before the first trade.
- **A chart left open across the evening roll** moves to the new session's grid at the roll. It shows the same bars as a chart opened afterwards, and no volume is counted twice.
- **Sizes that divide the hour** (every other menu size) are unchanged. They were never affected.

**Where history meets the tape** (every size):
- **History is used only before the first loaded trade.** From that trade on, the tape counts every print.
- **One combined bar:** history and the tape that share the first live bar's period are one bar, labelled "history + tape". Before, that period's history was dropped without a word.
- **A history row that spans the first loaded trade** can't be split, so it is left out. The tape holds its prints from that trade on. Only what the row holds beyond them traded earlier, and when that is more than nothing the readout says exactly how much. A desk that back-filled its tape from the session open usually holds the whole row, so nothing is said after the evening roll.
- **A gap at the start:** when nothing is loaded for 5 minutes or more between the history (or the session start) and the first loaded trade, the readout says "nothing loaded from … to …". For example, a replay opened at 08:30 says nothing is loaded since the 17:00 open.

**History problems are said** in the readout, for minute and daily history:
- a failed request ("minute history failed: timeout — none is shown");
- a refusal by the provider ("refused the request (code N)"; code 7, no data, is not a refusal);
- no rows at all;
- a reply that starts later or ends earlier than the window asked, by more than 4 days (a weekend and a holiday).

## What changed

| File | Change |
|---|---|
| `src/desk/chart/chart.ts` | **Session start changes:** on a size that counts from the session start, the live bars are rebuilt and the kept history rows re-bucketed from the new start (`syncData`, `countsFromSession`). **History before the first loaded trade only:** `buildHistory` cuts rows at the first loaded trade (`tapeStartUs`), reports a spanning row and a 5-minute-plus gap, and is rebuilt when that trade changes. **Tick-history bars** are on the live grid (the store's session start) and use only prints before the first loaded trade (`tickBars`, `sliceTape`). **One bar where history and tape share a period:** `combine` joins them for time bars as it already did for day bars (`joinPeriodBars`). **Failures:** `requestHistory` keeps reply notes (`fetchNotes`) and says a failure. The history is rebuilt only when the cut it uses moves (`historyCutNow`), never per print on day, week or month charts. A refusal of the chart's own rows survives a symbol join. |
| `src/desk/chart/history.ts` | `historyFetchNotes` (refused, empty, late start, early end), `HISTORY_GAP_US` (5 minutes), `HISTORY_SLACK_DAYS` (4). |
| `src/desk/panels/chart-panel.ts` | Passes the hub's `refused` code along with the rows. |
| `server/desk/service.mjs` | The `BARE` line's reply code travels with the rows when it is a refusal (not 0, not 7); the `bars` reply carries `refused`. Live and replay history. |
| `docs/CHART.md` | Time bars: which open, the single grid, the rebuild at a session change. History precision: where history meets the tape, the notes. |
| `tests/desk-chart-session-anchor.test.mjs` (new) | Nineteen tests, below. |

## Checks actually run

**New tests** (`tests/desk-chart-session-anchor.test.mjs`, 19 of 19 pass). Expected bars come from `expectBars`, which applies the documented rule straight to the raw rows and prints. It never calls the desk's bar code.
- **A1 (fresh replay), 75 minutes and 4 hours:** history arrives while the store still holds the first recorded event (27 s after the open), then the first prints. Bars equal the documented bars from the open. Every row and print is counted once (465 + 14), and history is not asked for again.
- **A2 (evening roll), 75 minutes:** Monday's tape starts at 13:05; history is asked again to Tuesday's open and includes Monday's rows.
  - After the roll the bars equal the documented bars from the new open, with a total of 465 + 410 + 24.
  - The 13:00–13:15 row (105) spans 13:05 and is left out. The tape holds 8 of it, so the readout says 97 traded before 13:05 and is not shown.
  - A chart opened afterwards on the same data draws the same bars.
- **A2 (daylight saving and 4 hours):** a 45-minute chart across the weekend that ends daylight saving (73 hours between opens) moves to the new grid. Friday's first bar is at 13:15Z and Sunday's first at its 23:00Z open. A 4-hour chart across a weekday roll keeps the same bars.
- **Seam, 5 minutes:**
  - Rows 13:30–13:34 make one history bar (15).
  - Rows 13:35–13:36 plus the first prints make one "history + tape" bar (19).
  - The 13:37 row spanning the first trade at 13:37:30 is left out. The tape holds 4 of its 8, and the readout says 4 is not shown.
  - A new session start rebuilds nothing on a 5-minute chart.
- **Gap note:** a first trade 15½ hours after the open says "nothing loaded from … to …"; one 2 minutes after says nothing.
- **Tick history, 75 minutes:** its bars are on the live grid, stop at the first loaded trade and join the first live bar. Each print is counted once (13 in the shared bar).
- **A3 on the chart:** a timeout, a refusal (rp 3) and an empty reply each give their note in `historyNotes` and in the readout. A failed reply followed by a good one drops the failure note and shows the history.
- **After the second review (see below):** a Schwab-like tape without sizes says nothing at the roll; a 120-day chart answered with the desk's 60 days says nothing about a late start; a day chart across the roll counts Monday's 1,200 once (this test fails on ac4dc1e; the reviewer measured 2,400 on that code), and a Schwab day chart keeps its daily row; the gap note survives the roll; a reset to a later session start re-counts the history.
- **After the review (see below):**
  - **B2:** a roll on a tape back-filled from the open, first print 4 ms after it. When the history row holds no more than the tape (5 = 2 + 3), nothing is said. When it holds 9, the readout says 4. Totals and bars equal the documented ones either way.
  - **B1:** on a day chart, history is built once over 51 print updates. On a 5-minute chart it is built once, plus once when the first loaded trade moves.
  - **L1:** a 75-minute chart that is not following keeps its right-edge time across the roll, within one bar, before the new history arrives.
- **`historyFetchNotes` by hand:** inside and outside the 4-day slack at both ends of the window, empty, currency pairs, refused.
- **Hub:** a `BARE` with rp 3 reaches the `bars` reply as `refused: 3`; rp 7 and rp 0 do not.

**The first nine tests on unchanged `main`: 0 of 9 pass.** On the A2 example, `main` totals 1,004 contracts against the documented 899. The 105 extra is the spanning row, counted on top of the tape that also holds those trades.

**Existing chart and history tests:** 249 of 249 pass, across 24 files (`desk-chart*`, `desk-oct2*`, `desk-bars`, `desk-causal`, `desk-footprint*`, `desk-composite*`, `desk-tpo*`, `desk-replay-causal`, `desk-history*`, `desk-monday*`, `desk-look*`).

**Cost of the rebuild at a session change:** offline, the bar builder over 1 million prints took 15–24 ms and over 3 million prints 55 ms (75-minute bars). It happens only on sizes that don't divide the hour, once per session change.

The local gate and the independent reviews are reported on the PR.

## Independent review of 484dffc, and what changed

A fresh reviewer that had not seen the author's reasoning found two blocking problems and four low ones. All are fixed or stated here:

**Blocking, fixed**
- **B1: day, week and month charts rebuilt their history on every print.** The cut those charts use is "none", so it never equalled the first trade's time. Bar numbers were right, but it cost CPU on every frame. Now the history is rebuilt only when the cut it actually uses moves.
- **B2: a false note after every evening roll.** On a desk whose tape is back-filled from the session open, the first history row after the roll spans the session's first trade. The old note said its history before that trade was not shown, though the tape held all of it. Now the row's volume is compared with the tape's own prints inside it, and only a real shortfall is said, with its size.

**Low, fixed**
- **L1:** a chart that was not following jumped to the history and tape seam at the roll. The view is now placed after the live bars are read.
- **L2:** a history bar is joined to the first live bar only where history is cut at the first trade, so sizes of a day or more can't count a period twice.
- **L3 (in part):** the "no minute history returned" note now says that a window without trading, such as a weekend or a holiday, has none, when the window is 4 days or less.
- **L4 (in part):** a refusal of the chart's own rows survives a symbol join.

**Low, stated here as limits** (below): the Schwab adapter's reply code, and refusals on continuous series and joined older symbols.

## Second independent review (of ac4dc1e), and what changed

A second fresh reviewer found two new blocking problems, one blocking-class problem that was already on `main`, and three low ones. All are fixed, each with a test that fails on ac4dc1e:

**Blocking, fixed**
- **A false shortfall note on Schwab charts at the roll.** A Schwab tape is level-1 last prices with no trade sizes, so the whole row looked missing. A tape without trade sizes is no longer compared, and nothing is said. The note's wording now reads "N of its volume is not in the loaded trades and is not shown", which stays true if condition trades are left out of the tape (a setting, on by default).
- **A false "starts later than asked" note above the desk's own 60-day cap.** For example, a chart set to 120 days that moves from a Schwab stock to ES or to a replay. The panel now passes the window it actually asked, and continuous-series rows are not checked against a single window.

**Already on `main`, fixed here (same kind of problem: history and the tape counting the same trades)**
- **Day, week and month charts counted the closed session twice after the roll.** The daily history asked then can hold that whole day, and the tape still holds its trades. Daily rows are now kept for trading dates before the first loaded trade's; that date and later are the tape's, and a shortfall is said.
  - On a tape without trade sizes (Schwab), the daily rows are all kept, as before.
  - This assumes Rithmic already serves the day's daily row at 17:00 CT, which is not verified live; the rule is correct either way.

**Low, fixed**
- **Failure path:** a failed reply re-combines the bars at once, and only a failed load counts as a failed request (an error while drawing doesn't).
- **The gap note** is measured from the first trade's own session, so it survives the roll.
- **A reset that moves the session start** re-counts the kept history too.

## Third independent review (of 7402c8c), and what changed

A third fresh reviewer found nothing blocking. It traced and reproduced, on Rithmic-sized data, a 75-minute chart across two rolls, a day chart across two rolls, a week chart across the Friday to Sunday roll and a cancelled first print. In each, every print and every history row before the first trade was counted once, and the 75-minute chart equalled one opened afterwards. Its low findings:

**Fixed**
- **A malformed history reply could fail every frame.** An error while reading it escaped, and the chart tried again at each frame. A reply is now kept only once its notes and bars are built. Otherwise the readout says "could not be read" and the earlier load stays (new test: no unhandled error, frames go on).
- **The late-start and early-end notes read like a fault.** A young contract or a provider's own depth (Schwab keeps about six weeks of minutes) is normal, so they now say what came back: "minute history returned starts …; the N-day window asked began … (nothing earlier came back)".
- **A symbol join lost the window asked:** it now keeps it.

**Stated as limits** (below): Schwab intraday volume after the roll; a daily-row note that can go stale on sessions opening after 00:00 UTC; Rithmic's row end time.

## Fourth independent review (of 2003821), and what changed

A fourth fresh reviewer found nothing blocking: no volume counted twice or lost, and no false note in normal use. It checked a failed older request racing a newer one, an unreadable first reply, and a failed request after the roll. Its low findings are all fixed:
- **L1: day prices on a partly loaded first date.** When the tape for the first loaded date started mid-session (a back-fill not done), that date's daily row was dropped, so the day bar showed only the partial tape's open, high and low. `main` showed the right prices but counted the volume twice. Now that row stays for the day's open, high and low, and adds only the volume the tape doesn't hold, with buy and sell unknown. The day bar then has the row's prices and its total volume. New test: 1,200 contracts with open 7700, high 7900, low 7600.
- **L2: a failed request rebuilt the earlier history without its own settings.** The symbol-join notes, joined symbols and continuous series were cleared when the request went out. A reply's state is now taken only when it is accepted, so a failure keeps the earlier load exactly as it was built.
- **L3: an error after a reply was taken** now settles the view without a failed-request note.
- **L4:** when even the earlier load can't be rebuilt, the note says "none is shown".
- **L5: plain words.** An unreadable reply says "could not be read (the reply was malformed)"; the raw error goes to the console. A refusal says "code N", not "rp N". The window notes read "the minute history that came back starts …".

## Fifth independent review (of 6415955), and what changed

- **Blocking, fixed: a pending request was re-sent every second (a regression from the fourth round).** After a reply's join state moved to "taken on acceptance", the once-a-second corporate-actions check saw the new symbol join as not yet loaded while its request was still out. It asked again every second, for the chart and every joined symbol, and a late failing duplicate could put a false "failed" note over good history. The check now compares with the joins of the request that is out. A new test: a join entered while the reply is pending gives one request for the chart and one for the old symbol over ten checks, and no failure note. The reviewer measured 10 and 10 on 6415955, against 1 and 1 on 2003821.
- **Low, fixed: stale state with cleared rows.** The continuous-series and join state is now cleared wherever the history rows are, and when a failure leaves none, so an old series can't draw roll marks.
- **Low, fixed: the daily-row note's wording.** It now says what is measured ("N of its volume is not in the loaded trades — added to the day bar …") rather than a cause. Desk checklist item 6 compares a real Rithmic daily row with the tape after a roll.

## Review of the endpoint documentation (fce3a5d), and what changed

A fresh reviewer checked every endpoint claim against its source: the November 3 extract, the November 6 capture files, `Worker.cs` and both versions of `service.mjs`. It confirmed that nothing outside `docs/` changed since dd9ec88, and found no blocking points. Its low points are fixed:
- "2–60-minute rows" now says the 11 sizes compared.
- The first November 6 read is marked as recorded only in the session record.
- The return-code sentence says the branch passes on a refusal code but still can't tell 0 from 7.
- "If a row were stamped earlier…" is its own point.
- The request is described as "asking for" 30 rows.
- Checklist item 5 names both unmeasured parts, the trade-time basis, and what an empty reply means.
- STATUS's 7A bullet states the assumption behind "no volume counted twice".

**A second fresh review (of 2033425)** confirmed the claims again and found no blocking points. Its low points are fixed:
- STATUS says "a history row ends where the next one starts", and names the sizes measured.
- The 1-minute inference says it rests on the longer sizes.
- The 3-day start check is named.
- Checklist item 5 uses each late print's own source time.
- "Saved anywhere" now names the places checked.
- The defect note is on `main` since PR #159.
- "The seam" is written out.

Left for a later code batch: the comment at `server/desk/recorder.mjs:110` ("request/response history is cached separately") is out of date. No such cache exists.

## Limits

- **Offline only.** Not run in a browser, on the desk or on real recordings. The desk checklist below covers that after an install.
- **Day, week and month charts on Rithmic after the roll** depend on Rithmic sending the closed day's daily row (not verified live). The tests cover both: with it, the day is the tape's; without it, there is nothing to count twice.
- **Schwab intraday charts after the roll** show the closed session's bars from the price-only tape, with no volume. That is as on `main`, which dropped those history bars the same way. Keeping Schwab's minute rows there in place of the tape belongs to the Schwab work.
- **A daily-row shortfall note on sessions that open after 00:00 UTC** (CBOT grains at 19:00 CT; Eurex) is measured once when the reply arrives. It can stay while a back-fill is still loading. On `main` that row was counted twice.
- **Rithmic's minute-row end time: measured for the 11 sizes compared between 2 and 60 minutes, inferred for 1-minute rows, never checked against trades.** The join between history and the tape keeps a history row only when its end time is at or before the first loaded trade. That is exact when the end is the next row's start. See "Endpoint evidence" below.
  - **Measured on November 3:** for Rithmic ES rows of 2, 3, 4, 5, 6, 10, 12, 15, 20, 30 and 60 minutes, end minus start equalled the row length in every row returned. That excludes an end on the row's last second (one second short) or on its own start (zero) for those lengths.
  - **Inferred, not measured, for 1-minute rows:** their own end minus start was not printed. They summed exactly into the longer rows when grouped by their start times. That shows their starts and contents line up, not their end field. The inference rests on the longer sizes.
  - **Not established:**
    - whether a row's time span holds exactly the trades printed in it, because no row was compared with recorded trades;
    - Rithmic's documented meaning, because the SDK text is ambiguous (PROVIDER_ADAPTERS).
  - **What it would take to count twice:** a row stamped earlier than its trades. Then a whole row of trades at the join could be counted twice. Nothing seen suggests that.
  - The earlier wording, "at most one print", had no evidence behind it and is withdrawn.
- **A spanning history row is left out.** What it holds beyond the loaded trades inside it is not shown, and the readout says how much. Its prices are not placed: a row can't be split.
- **Schwab reports every history failure as "no data"** (rp 7, `server/desk/schwab.mjs`), so the chart says "no minute history returned" rather than a refusal. Changing the adapter is outside this batch.
- **A refusal is not carried** for the contracts of a continuous series or for a joined older symbol. Only the chart's own rows carry it.
- **The tape is taken as complete from its first print on.** A gap inside the tape is a separate matter.
- **The gap note says only that nothing is loaded.** A thin market whose first trade comes 5 or more minutes after the open shows it too, which is true.
- **A 4-day slack** hides a reply that is short by up to 4 days at either end of the window.
- **Earlier sessions on one grid** (described in CHART) is kept as the rule. It is documented, not changed.

## Endpoint evidence

**Raw data.**
- No raw Rithmic history row has been saved in any place checked (the evidence folder, the November 3 session's scratchpad, the recorder, the hub):
  - the October 5 probe kept counts only;
  - the recorder never writes history replies;
  - the hub keeps no history cache;
  - the rows in the October 14–15 TPO probes and the November 3 `probe*.mjs` files are synthetic.
- The November 3 measurement survives only as its scripts and their printed summaries, in that session's record. An extract is kept on the desk PC: `runtime\claude-evidence\nov3-rithmic-bars-transcript-extract.txt`, not in git.

**November 3, measured** (`docs/handoff/2026-11-03-custom-chart-sizes.md`, PR #144). The runs came from the desk page in the browser pane, through the desk's own `bars` request, `rithmic|CME:ESZ6`, covering the 4 days to "now" (3 days for the 7, 25, 40, 45 and 50-minute start check).
- **The rows that came back:**
  - 2,751 one-minute rows, the first at 23:00Z on November 1.
  - For each of 2, 3, 4, 5, 6, 10, 12, 15, 20, 30 and 60 minutes, the distinct values of end minus start were exactly that length, in every row.
  - No row's start was off the clock grid.
- **Against the sum of the 1-minute rows** grouped by start time: 4,953 bars (1,737 + 3,216), with no difference in open, high, low, close, volume or sides, and none missing.
- **The bridge passes the SDK's own start and end times through unchanged** (`scripts/rithmic_bridge/Worker.cs` `Bar`: `StartSsboe/StartUsecs`, `EndSsboe/EndUsecs` into fields 4 and 5).

**November 6 reads**
- **First read** (11:19 CT; recorded only in the session record, no evidence file): the client stopped waiting after 60 s, and the hub does not log `bars` replies, so its outcome is unknown.
- **Second read:**
  - The protocol was checked first: `{ op: "alerts", rid: 910001 }` was answered ok in 1 ms.
  - Then `{ op: "bars", rid: 910002, id: "rithmic|CME:ESZ6", type: "minute", period: 1, start: 1793975400, end: 1793977200, profile: false, startDate: "20261106", endDate: "20261106" }` (asking for 30 one-minute rows, 08:30–09:00 CT) was sent at 17:28:53.148Z.
  - It got `{ ok: false, error: "timeout" }` at 17:33:53.149Z, the hub's own 300-second limit.
  - The hub received the request and answered. The bridge or Rithmic's history service did not answer within the limit, and the records can't say which.
  - At the time, all 13 Rithmic books were empty after the 23:14 CT (November 5) re-login. That is a separate open defect: `docs/handoff/2026-11-06-rithmic-relogin-books-defect.md`, on `main` since PR #159.
- **Third read**, after Kevin's Rithmic reconnect and once every trade catch-up had ended:
  - The same request, `rid: 910004`, sent at 20:21:40.559Z.
  - It got `{ ok: true, rows: [] }` 31 ms later.
  - The installed hub drops the reply's return code, so "no data" can't be told from a refusal. This branch passes on a refusal code (anything other than 0 or 7), but still can't tell 0 ("OK, empty") from 7 ("no data").
  - On November 3, Eurex contracts answered the same way. The November 3 ES requests that returned rows ran up to "now"; this one asked for a closed window.

**What this means for the cut-off.**
- *Measured:* end equals start plus the length, for the 11 sizes compared between 2 and 60 minutes. For 7, 25, 40, 45 and 50 minutes only the starts were checked.
- *Inferred:* the same holds for 1-minute rows, and the end is the next row's start, which is the meaning the join between history and the tape assumes.
- *Not established:* whether a row's span holds exactly the trades printed in it.
- No code change follows from this. Desk checklist item 5 compares one real 1-minute row with the recorded trades of its minute.

## Desk checklist (after an install, on Kevin's deployment decision)

1. **75-minute ES chart, opened before the 17:00 CT roll and left open:** after the roll its bars match a 75-minute chart opened afterwards, and the newest session's first bar starts at 17:00 CT.
2. **Fresh replay from a session start, 75-minute and 4-hour charts:** bars start on 17:00 CT plus whole bars, not a few seconds after.
3. **Replay opened at 08:30 CT:** the readout says "nothing loaded from … to 08:30".
4. **A 5-minute and a 15-minute chart:** unchanged.
5. **One real Rithmic 1-minute row against the recording** (from a desk history request during the first look, no extra provider action). It checks the two parts not yet measured:
   - its end is its start plus 60 s;
   - its volume equals the recorded trades in [start, end), counted by each trade's own source time, not the time it was received. For a late print, use the source time the tape keeps for it, not where it is placed, and note any late print in that minute.

   If the request returns no rows, as the closed-window read did on November 6, that is recorded as "not measured", not as a pass.
6. **After one evening roll, a Rithmic day chart:** the closed day's daily row against the tape's volume for that date. A daily-row note there means the provider's daily volume and the tick stream differ (or the back-fill was short); the day's volume is the row's either way.
