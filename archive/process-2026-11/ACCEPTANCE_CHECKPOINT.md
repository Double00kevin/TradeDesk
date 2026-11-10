# Windows workflow checkpoint — acceptance steps

Scope: prove the complete Windows workflow — chart / footprint / VWAP → recording → replay / seek / reopen →
analysis / export — and then the agreed workload (PROJECT D06 and the "Workspace and workload" acceptance row),
**before further feature expansion**. This document is the procedure; results are posted in
`gpt_claude discussion.md` for GPT's independent review. Nothing here marks the checkpoint or the product complete:
the checkpoint passes only when parts A, B and C all pass on Kevin's PC with the evidence listed under each.

Standing rules apply throughout: analysis only, no order execution. Kevin performs desk / bridge /
R|Trader Pro start, stop and login. In this chat Kevin explicitly approved GPT's Windows browser checkpoint,
recording controls and 12/6/3 layout/subscriptions using existing feeds; that grant does not permit credential
access, native provider/process management, orders, commits or pushes.

## Part A — offline checks (no desk, bridge, browser or provider)

`scripts/desk/checkpoint-offline.mjs` runs the desk's own server code (Recorder, replay sessions, seek,
saved-replay reopen, bars, footprint, VWAP, Deep Delta, profile, Pattern Builder run, export and journal record)
in one Node process, in a scratch runtime under `--out`. It starts nothing and only reads its input.

Checks (each PASS/FAIL; exit code 0 only when all pass), at 5 clocks spread over the range plus a clock at a
timestamp tie and one just after a GAP:

1. every instrument has trades in the range (and, with `--recordings`, hour files were found);
2. the replay opens over the range and states its coverage (missing hours, GAPs, damaged/unreadable files);
3. seeking back to each clock from the end gives the identical market state and chart values (digests of the
   tape, book, 1-minute / 5-minute / 100-tick / 4-tick Renko bars and footprint cells, session / rolling / orders /
   anchored VWAP, Deep Delta classic and size ranges, volume profile, bar-quality flags);
4. a restarted desk reaches the identical state at each clock;
5. a saved replay reopened from its on-disk checkpoint gives the identical state at its position;
6. the same replay rebuilt from the range start (checkpoint removed) gives the identical state;
7. no future data: at each clock the replay equals a recording cut at that clock;
8. rolling 5-minute VWAP at the last bar equals a direct tape scan (or is unknown when the window is not covered);
9. a Pattern Builder run (close > rolling 15-minute VWAP) at the clock has hits only before the clock; the export
   names the replay position; the journal record validates (no fills, not P&L);
10. rewinding before the run clears it.

Commands (PowerShell, from `C:\Users\doubl\Projects\TradeDesk`; no elevation):

```powershell
# Synthetic: the desk simulator with trade corrections, a desk restart, a missing hour and a GAP
node scripts\desk\checkpoint-offline.mjs --simulate 0.03 --source sim --keys CME:ESZ6,CME:NQZ6 --from 2026-10-06T13:00:00Z --to 2026-10-06T15:20:00Z --out runtime\claude-evidence\checkpoint\windows-sim

# Desk recordings (part B step 5): copies the range's hour files read-only, never writes to runtime\live-store
node scripts\desk\checkpoint-offline.mjs --recordings runtime\live-store --source rithmic --keys CME:ESZ6,CME:NQZ6 --from <UTC start> --to <UTC end> --out runtime\claude-evidence\checkpoint\windows-live
```

Run `--recordings` after `TradeDesk.cmd stop` (or on hours that have closed), so no hour file is still being written.
Evidence: `<out>\summary.txt`, `<out>\results.json` (timings, memory), `<out>\pattern-report.json/.csv`,
`<out>\journal-record.json`, with SHA-256 of each.

Part A alone proves the desk code on recorded lines; it is not proof of the live UI, live recording or the workload.

October 11 finding: 11/11 deterministic checks can pass while restart back-fill prints in the raw recording
are omitted by replay. Acceptance also requires an independent live/recorded comparison at a documented cutoff,
with source-time/price/side quantities and legitimate duplicate-print multiplicity checked. Provider historical
print fragmentation must be reported separately; it cannot excuse missing volume. Current checkpoint fails this check.

## Part B — Kevin-operated live workflow on Windows (market open)

GPT performs the approved browser/recording work and reads evidence; Kevin performs every start/stop/login step.
The current run uses twelve distinct CME contracts because Kevin currently holds only CME data. Other exchanges
remain in scope and unverified. Laptop remote-session results do not establish physical-monitor/local rendering acceptance.

1. R|Trader Pro logged in with **Allow Plug-ins**. Start the desk: `TradeDesk.cmd`. Record the time (CT).
2. Settings: recorder **Record all subscribed market data** on. Open charts for ES and NQ front month:
   one footprint chart, one price chart with VWAP (session) plus VWAP rolling 15 minutes and an anchored VWAP,
   Deep Delta below one chart. Keep them running at least 60 minutes, across at least one full clock hour.
3. During the run: screenshot each chart (footprint bid × ask filled on both sides, VWAP lines, Deep Delta
   values) and the Time & Sales (BUY/SELL shown). Note the time of each screenshot.
   **FIX2 rerun:** include one Kevin-operated intentional restart during this capture. GPT first saves matched live snapshots/readouts, then requests the stop, preserves the closed recording while the desk is stopped, and asks Kevin to start again. Keep R|Trader Pro running. Record both restart times and verify HTO/REF plus history completion, side-conflict/ambiguous counts, book/MBO/stat/reference state and matched trade/bar content. Preserve fresh post-restart snapshots before the final stop. Use port 8740 only; the verified older 8741 host shares dist pages and contributes background load but is outside this checkpoint.
4. Stop the desk: `TradeDesk.cmd stop`, and record what it prints (pending FIX9: only "stopped cleanly" counts as closed recordings and a returned bridge logout; WITH ERRORS or unknown keeps the recording state unconfirmed). Confirm files exist under
   `runtime\live-store\<day>\rithmic\CME_ESZ6\` and `...\CME_NQZ6\`. For pending segment-format delivery (staged, FIX9), preserve **every** `HH.ndjson.gz` and `HH.pNNN.ndjson.gz` plus its available matching `.idx.json` sidecar. Copy closed files by value, verify the complete source/copy inventory and fingerprints, and validate each gzip/JSON stream independently. A damaged original stays damaged and unchanged; later valid parts must remain readable and coverage must retain the uncertain interval. Production delivery/acceptance remains in STATUS.md.
5. Part A on the recording (the `--recordings` command, range = the recorded hours). Claude reads the results.
6. Start the desk again (`TradeDesk.cmd`; market connection not needed for replay). In a **Replay** panel:
   **Open a replay** over the recorded range for ES and NQ → **Play**, **Pause**, **Go to** three typed times
   (forward, then back) → the chart's footprint / VWAP / Deep Delta at each time must match the step-3 screenshots
   for the bars that were complete at that time. Pause and preserve the exact clock/message position.
   To test durable reopen, Kevin normally stops the desk; GPT preserves/validates the closed recording and saved replay.
   Kevin starts it again, then use **Saved replays → Reopen** and compare the same position and values.
   The active **Close replay** button explicitly forgets/deletes that saved session; it is not this test.
   Closing only a panel does not stop its backend replay, so it need not offer Reopen until after restart.
7. **Pattern backtest** on the replay chart: Run the rule "close > VWAP rolling 15 min" → hits only before the
   replay position → **Export report (JSON)** and **Export hits (CSV)** → **Send to journal** → the journal shows an
   analysis record (no fills, not P&L). Compare the exported values with part A's `pattern-report.json` for the
   same range and position.
8. `TradeDesk.cmd stop`.

Evidence: screenshots (times noted), the exported files, `runtime\desk\server.err.log` tail, part A results on the
recording. **Pass:** every part A check passes on the recording; the UI values in steps 6–7 equal the live
screenshots (complete bars) and the part A values; reopen returns to the same position; no error toasts.

## Part C — workload (PROJECT D06; "Workspace and workload" row)

Target: 12 instruments, 6 charts, 3 child windows on Kevin's monitors, live data, at least 30 minutes, then the
same layout over a replay. Measure:

- per window: frame interval p50 / p95 / p99 / max, long tasks (count, total ms);
- main heap, desk server memory (working set) and CPU, browser memory;
- per instrument: last-trade age (latency proxy), client gap/reset counts, server vs client trade counts;
- seek / rebuild time on the replay; recovery after a deliberate stall (hide a window 60 s, show it again);
- window and monitor restoration after `TradeDesk.cmd stop` / start.

**GPT-reviewed criteria for the first Windows run; Kevin confirms the run and any resource budget:**

- Compare server/client/recorded data at a matching instrument and delivered position after delivery catches up:
  trade counts, quantities and an ordered-content fingerprint must agree. An unresolved gap or mismatch leaves
  completeness FAIL/PARTIAL even if visible. Absence of gap counters, or counts from differently timed status
  messages, does not prove zero loss. Preserve the measured client before any reset/watch; use a separate snapshot connection and confirm that the measured client remains unchanged. A reset followed by equality proves only the replacement snapshot.
- Every observed lag/back-pressure state is visible and recovers. Record recovery time and outstanding gaps.
- After a 5-minute settling period, visible-window p95 frame interval ≤ 50 ms and no long task over 500 ms.
  Report p50/p99/max, sampling length and background-window exclusions; unavailable metrics remain unknown.
- Memory need not be flat while trades and heat/history are retained. Report working set/heap and retained
  rows/columns per window and server, plus growth per million added rows. Then pause a fixed recording and
  repeat the same seek/restore cycle: compare post-quiescence memory and unchanged retained state for residual
  growth. If no fixed-input/endurance observation or agreed resource ceiling exists, memory acceptance remains
  PARTIAL; a five-minute simulator trend does not pass or fail it by itself.
- Saved layout and three child-window intent restore after the operator's stop/start. Verify monitor placement
  visibly on Kevin's displays; restoring panels alone does not prove physical-monitor recovery.

Before each live screenshot record UTC capture time, instrument/contract, bar type, study settings/anchor and
the last delivered trade index or replay position. Compare against that cutoff after delivery has settled.
Keep provider corrections/unknown sides and incomplete coverage explicit; matching pictures at approximate
wall times is not sufficient to establish exact equality.

Measurement on Kevin's PC needs a browser driver on Windows (Kevin-approved) or manual Task Manager / DevTools
Performance readings; container measurements (Chromium headless, simulator, Linux) are recorded separately and are
not Windows acceptance.

## Not covered by this checkpoint (stays open)

MBO, vendor settings that are not specified, coverage limitations, historical GEX, P01 / P02 acceptance,
historical exceptions, and the F15.05 / E13 hypothetical fill/cost scope (UNRESOLVED) are unchanged by this
checkpoint. The nine guarded legacy tests remain tracked separately.
