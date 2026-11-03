# November 2, 2026 — the Alpaca print gap measured, and a short minute now fetched back (`fix/alpaca-short-minute`; finding 19)

## Visible outcome

When Alpaca's minute bar shows the desk missed prints in that minute, the desk now fetches that minute again about five seconds later and merges in only what it lacks. Footprint, volume, delta and the tape come out complete a few seconds after a gap instead of staying short until the next restart. Nothing else on screen changes. **High-risk class (recovery path): this needs Kevin's one deployment decision before it is installed. It is not installed.**

## What was measured (the recording of November 2, `runtime\live-store\2026-11-02`, and the running hub's own figures; scripts and output in `runtime\claude-evidence\alpaca-gap-20261102\` on the desk PC)

| Question | Answer |
|---|---|
| How much is missing? | SPCX: 8 of 389 regular-hours minutes differ from Alpaca's bars, 2,443,146 shares delivered live of 2,455,534 (0.5 % short). SPY: 10 of 389, 1,421,348 of 1,425,548 (0.3 % short). The worst single minute is about 15 %. |
| Does a fetch recover them? | Yes, on every hole it had the chance to fill. The 13:14 CT restart's back-fill held every missing SPCX id before it (id by id), and the opening minute's fetched rows add up exactly to the provider's bar on both symbols (SPCX 806 / 110,480; SPY 156 / 6,492). |
| Still missing from Monday's tape | After 13:14 CT nothing fetched them: SPCX 2,146 shares, SPY 3,083. They stay missing for that day. |
| When do prints go missing? | Only while Alpaca delivery runs late. On SPCX, whose ids are a running count, every hole except the restart's sits between prints delivered about 0.7 s or more late; normal delivery is about 30 ms. Lateness alone does not lose prints: SPY's quotes ran over 0.5 s late in 40 of 390 minutes and prints went missing in 9 of them. No disconnect is logged. |
| Is it the desk program? | No. The hub's own per-minute timing is healthy through every gap since 13:14 CT: its longest pause in those minutes is 47 ms, against about a second of lateness. Its pauses since the start peak at 489 ms, in other minutes, and no stall was recorded. |
| Is it the local test gate? | No. None of the gap minutes overlapped a gate run. |
| Is it Alpaca's or this PC's line? | **Not settled.** At 13:27:47 CT all three providers went late in the same second, which points to this PC's network or line. At 11:40 CT Alpaca froze for about 15 s and Rithmic for about 7 s, while Schwab did not. But of Alpaca's 179 slow seconds in the session, 120 had no other provider slow at the same time, so Alpaca's own path also runs late. Each provider also has slow seconds of its own (Rithmic's ES prints 810). |
| Why does lateness lose prints? | Inferred, not proven: Alpaca documents buffering outgoing messages for slow clients; what we see is holes without a disconnect while its stream is behind. |
| Are Alpaca's bars the truth? | Nearly. At SPCX 17:55Z the desk held two more prints than the bar (no duplicate ids; they were stamped in the minute's last 8 ms), and at 17:40Z its history held 480 shares (SPCX) and 85 (SPY) its bar did not count. A difference left after a repair is not by itself a lost print. |

## Changes

- `server/desk/alpaca.mjs`: the bar check emits `TS` when the bar counts more prints than the desk received or excluded (also for a minute with no print at all, when the subscription was older); not for a subscription inside the minute, whose own back-fill covers it. `history()` takes `repair: true`: `end` is exclusive, its facts sit under `SPY #short-minute`, and a failed request ends `HTE 7`, so it does not mark the market's history failed. The bar-check sentence no longer says "usually the opening burst".
- `server/desk/service.mjs`: `repairShortMinute`: 5 s after the bar, one request per market at a time (minutes that fell short meanwhile go together), at most 60 per market per session, each in its own recorded history window (`HTO … short-minute`). One log line with the outcome. The merge, the trade-id rule and the replay path are the existing ones.
- `server/desk/adapters.mjs`, `docs/ADAPTERS.md`, `docs/ALPACA_MARKET_DATA_REFERENCE.md`: the `TS` line and the measurement.
- Tests: `tests/desk-alpaca-open-minute.test.mjs` (the real opening minute with the real missing prints, fixture `alpaca-open-minute-missing-2026-11-02.json`: totals equal the provider's bar, no print twice, a replay gives the same tape; when the source asks and when it does not) and `tests/desk-alpaca.test.mjs` (the whole path through the desk against the stand-in).

No recording-format or engine version change: `TS` is not recorded, and a replay reads the window as any other.

## Risks checked

- **Double counting:** a row whose trade id the tape holds is dropped (existing rule, test). A print stamped exactly at the next minute's first microsecond stays out (test).
- **Replay equals live:** same tape from the recorded lines (tests, real minute and full path).
- **False "failed" state or a cascade:** a failing repair leaves history "merged" and starts no session refill (test). Only a request that times out after 60 s takes the existing failed path, with its one refill per session.
- **Load on the paid feed:** at most one trades request per market per short minute, 60 a session; each merge resends a chart snapshot, and each repair has its own short history window. If gaps become frequent on `sip`, the cap stops the requests and the log says so.

## Checks actually run

The measurements above; the two test files; the local gate and fresh reviews on the PR. **Not seen live:** nothing here has run on the live desk or on a real stream gap.

## Limits

The repair restores the prints; it does not stop the lateness, and it cannot fetch what happened during a desk restart in the book (trades only). The side of a fetched print is inferred from fetched quotes, as in every back-fill. Whether the line or Alpaca causes the lateness needs one more trading day with a simple network measurement beside the desk: a one-a-second ping of this PC's router and of a public address during market hours, lined up with the late seconds.

## Desk checklist (after the install, during market hours)

1. `runtime\desk\server.log`: after an `alpaca bar check` line ending "the desk fetches that minute back", a line `alpaca short minute … fetched N rows …, inserted N` about five seconds later.
2. The next chart refresh on that stock: the minute's volume now matches the provider's.
3. No "history failed" on the stock's chart at any time because of it.
