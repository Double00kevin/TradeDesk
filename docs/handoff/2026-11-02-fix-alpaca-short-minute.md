# November 2, 2026 — the Alpaca print gap measured, and a short minute now fetched back (`fix/alpaca-short-minute`; finding 19)

## Visible outcome

When Alpaca's minute bar shows the desk missed prints in that minute, the desk now fetches that minute again about five seconds later and merges in only what it lacks. The tape, volume and footprint totals come out complete a few seconds after a gap instead of staying short until the next restart; delta moves little, because most prints on the free feed have no known side (finding 22). Nothing else on screen changes. **High-risk class (recovery path): this needs Kevin's one deployment decision before it is installed. It is not installed.**

## What was measured (the recording of November 2, `runtime\live-store\2026-11-02`, and the running hub's own figures, saved as `hub-metrics-20261102.json`; scripts and output in `runtime\claude-evidence\alpaca-gap-20261102\` on the desk PC)

| Question | Answer |
|---|---|
| How much is missing? | SPCX: 8 of 389 regular-hours minutes differ from Alpaca's bars, 2,443,146 shares delivered live of 2,455,534 (0.5 % short). SPY: 10 of 389, 1,421,348 of 1,425,548 (0.3 % short). The worst single minute is about 15 %, leaving out the 13:14 CT restart's partial minute. The counts include that restart's minute on both symbols, the 17:40Z reconnect, and SPCX 17:55Z, where the desk held more. |
| Does a fetch recover them? | Yes, on every hole it had the chance to fill. The 13:14 CT restart's back-fill held every missing SPCX id before it (id by id), and the opening minute's fetched rows add up exactly to the provider's bar on both symbols (SPCX 806 / 110,480; SPY 156 / 6,492). |
| Still missing from Monday's tape | After 13:14 CT nothing fetched them: SPCX 2,146 shares, SPY 3,083. They stay missing for that day. |
| When do prints go missing? | Only while Alpaca delivery runs late. On SPCX, whose ids are a running count, every hole except the restart's sits between prints delivered about 0.7 s or more late; normal delivery is about 30 ms. The exceptions are the 13:14 CT restart and 17:40Z, where the stream reconnected at 17:40:21 (`HTO reconnect` in the recording; the log has no line for it). Lateness alone does not lose prints: SPY's quotes ran over 0.5 s late in 40 of 390 minutes and prints went missing in 9 of them. The other holes came with no reconnect. |
| Is it the desk program? | No. The hub's own per-minute timing is healthy through every gap since 13:14 CT: its longest pause in those minutes is 47 ms, against about a second of lateness. Its pauses since the start peak at 489 ms, in other minutes, and no stall was recorded. |
| Is it the local test gate? | No. None of the gap minutes overlapped a gate run. |
| Is it Alpaca's or this PC's line? | **Not settled.** At 13:27:47 CT all three providers went late in the same second, which points to this PC's network or line. At 11:40 CT Alpaca froze for about 15 s, then reconnected, and Rithmic froze for about 7 s, while Schwab did not. But of Alpaca's 179 slow seconds in the session, 120 had no other provider slow at the same time, so Alpaca's own path also runs late. Each provider also has slow seconds of its own (Rithmic's ES prints 810). |
| Why does lateness lose prints? | Inferred, not proven: Alpaca documents buffering outgoing messages for slow clients; what we see outside 17:40Z is holes without a reconnect while its stream is behind. |
| Are Alpaca's bars the truth? | Nearly. Every minute checked against fetched rows matches its bar by unique trade id, 17:40Z included. The one exception: at SPCX 17:55Z the desk held two more prints than the bar (no duplicate ids; 600 shares, stamped in the minute's last 8 ms). |

## Changes

- `server/desk/alpaca.mjs`: the bar check emits `TS` when the bar counts more prints than the desk received or excluded (also after a subscription inside the minute, because a reconnect's seam starts after any hole; and for a minute with no print at all, when the subscription was older). `history()` takes `repair: true`: `end` is exclusive, its facts sit under `SPY #short-minute`, and a failed request ends `HTE 7`, so it does not mark the market's history failed. A live print a repair already fetched (same id and same stamp) is dropped before it is recorded and counted in `barChecks.<SYMBOL>.lateAfterRepair`. The bar-check sentence no longer says "usually the opening burst".
- `server/desk/service.mjs`: `repairShortMinute`: 5 s after the bar, one request per market at a time (minutes that fell short meanwhile go together), at most 60 per market per session, each in its own recorded history window (`HTO … short-minute`). Pending minutes wait through a reconnect, up to an hour. An answer with fewer rows than the bar said, or none in time, is asked once more after 30 s. A request that times out after 60 s closes as an empty answer; the source stops a repair's rows at 45 s, so no row reaches a closed window. A market already marked failed stays failed. A removed market is not fetched. One log line with the outcome. The merge, the trade-id rule and the replay path are the existing ones.
- `server/desk/adapters.mjs`, `docs/ADAPTERS.md`, `docs/ALPACA_MARKET_DATA_REFERENCE.md`, `docs/LIVE_PROTOCOL.md`: the `TS` line, the measurement and the window reasons.
- Tests: `tests/desk-alpaca-open-minute.test.mjs` (the real opening minute with the real missing prints, fixture `alpaca-open-minute-missing-2026-11-02.json`: totals equal the provider's bar, no print twice, a replay gives the same tape; when the source asks and when it does not) and `tests/desk-alpaca.test.mjs` (the whole path through the desk against the stand-in, including a real stream drop inside the delay, a partial answer, a request that never answers, a standing failed state, a late live print and a removed market).

No recording-format or engine version change: `TS` is not recorded, and a replay reads the window as any other.

## Risks checked

- **Double counting:** a row whose trade id the tape holds is dropped (existing rule, test). A print stamped exactly at the next minute's first microsecond stays out (test). A print the stream delivers after its repair is dropped by id and stamp, because per-symbol ids can repeat on another day (tests).
- **Replay equals live:** same tape from the recorded lines (tests, real minute and full path).
- **False "failed" state or a cascade:** a failing or timed-out repair leaves history as it was and starts no session refill; a repair does not clear a failed session (tests).
- **Load on the paid feed:** at most two trades requests per market per short minute (a desk start or a reconnect usually costs these two, inserting little), 60 a session; each merge resends a chart snapshot, and each repair has its own short history window. If gaps become frequent on `sip`, the cap stops the requests and the log says so.

## Checks actually run

The measurements above; the two test files; the local gate and fresh reviews on the PR. **Not seen live:** nothing here has run on the live desk or on a real stream gap.

## Limits

The repair restores the prints; it does not stop the lateness, and it cannot fetch what happened during a desk restart in the book (trades only). While a repair's window is open the market reads "history loading" and pattern and study alerts wait, normally about a second, at most about a minute plus any merge it waits behind. Session stats' back-fill figures show the latest repair instead of the session's. A merge of more than 64 separate gaps could make alerts re-examine prints (the existing limit of that log; Monday's largest was 17 on `iex`, not established on `sip`). A market marked failed stays failed through a repair (a successful reconnect seam still clears the label, as before), but a replay of that session reads it as merged after a repair (the tape is the same; only that label differs, as it already did for reconnect windows). A fetched print takes a side remembered under its id, and per-symbol ids may repeat across days on a desk running over several days (finding 23). A feed switch to `sip` without a restart could count one repaired minute's IEX prints twice if `sip` and `iex` ids differ for the same print (at most about 2.5 % of that minute; not measured). On `sip` the quote pages of a busy minute may run out, leaving later fetched prints with no side (not measured). The side of a fetched print is inferred from fetched quotes, as in every back-fill. Whether the line or Alpaca causes the lateness needs one more trading day with a simple network measurement beside the desk: a one-a-second ping of this PC's router and of a public address during market hours, lined up with the late seconds.

## Desk checklist (after the install, during market hours)

1. `runtime\desk\server.log`: after an `alpaca bar check` line saying the desk fetches that minute back, a line `alpaca short minute … the bar said N missing, inserted N` about five seconds later. The first minute after a desk start asks too; inserting nothing or little there is normal.
2. The next chart refresh on that stock: the minute's volume now matches the provider's.
3. No "history failed" on the stock's chart at any time because of it.
