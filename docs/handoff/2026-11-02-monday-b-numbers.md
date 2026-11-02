# Monday fixes, phase B — the hub's numbers (`claude/monday-b-numbers`, November 2, 2026)

Items 11, 6 and 3 of the Monday findings (`docs/handoff/2026-11-02-monday-findings.md`, committed by the parent session), built in a worktree during market hours (nothing touched the live checkout; the live recording was read, never written). PR: https://github.com/Double00kevin/TradeDesk/pull/130. Not merged, not installed: the parent session merges and installs after the close.

## 1. Visible outcome

| Item | Before (Monday morning) | After this PR |
|---|---|---|
| 11 — previous close on a Schwab stock | DOM header on SPY: "vs prior settlement 2026-10-29 769.36"; charts: "vs prev close 757.12 (10-30)" | both say Friday October 30: the DOM takes Schwab's dated value only when its date is the previous trading day, else the last daily bar's close (the chart's number), else the streamer's previous-close field dated the previous trading day by the calendar. ES on Rithmic unchanged ("prior settlement 2026-10-30 7614.00" / "prev close 7614.50": settlement versus last trade) |
| 6 — the opening-minute bar check | log: "provider volume 110480 / 806 trades, the desk's own prints 102203 / 733 — the desk's own bars are used"; cause unknown | the same line now ends "— 73 prints / 8277 shares the stream did not deliver (none excluded by the condition rule): a delivery gap, usually the opening burst; the tape holds what was delivered; the desk's own bars are used"; the facts carry `desk.excluded` and `why` |
| 3 — NQ option quotes nobody asked for | a board of options on the future, once started, ran until the market was unwatched (or longer, kept by the capture schedule); no log; the asking client unknown | the hub log names who started it (client label, market, mode, why Schwab was unavailable); the board stops when the automatic source returns to Schwab, when the market has no watcher, when its source disconnects, when the market is removed, at desk stop — each stop logged with its reason; the Rithmic Greeks/OI capability text says this account delivers CME option quotes on NQ (observed October 26 to November 2) |

## 2. What was found (item 6, from the recording and the log, read-only)

- The recorded 14:30Z minute (`runtime/live-store/2026-11-02/alpaca/US_SPCX/14.ndjson.gz`, `US_SPY/14.ndjson.gz`) sums to exactly the desk's totals of the log line: SPCX 733 prints / 102,203 shares, SPY 133 / 5,620. Every print is stamped inside the minute; none is stamped before 14:30:00 and recorded after; no back-fill row touched the minute; the log has no "print not counted" line today, so the condition rule excluded nothing.
- SPCX's IEX trade ids are a running count per symbol and day: `V:30` was the last print before the open, the minute's ids run `V:31` … `V:836` — 806 ids, exactly the provider's trade count — and the desk holds 733 of them. The 73 missing ids lie in 17 runs (1 to 17 ids each) between delivered prints stamped 14:30:01.550 and 14:30:10.325. In that window the stream's delivery lagged the source stamps by 1.2–4.3 s (14:30:01.5 → recorded 02.78; 14:30:04.9 → 09.20), against 160–400 ms in the first second. 14:31 (ids 837–1126, 290 prints) and 14:32 (1127–1335, 209) are contiguous and agreed with the provider's bars.
- Conclusion: the prints were never delivered by Alpaca's stream during the opening burst (the desk's WebSocket reader handles fragmented frames and drops nothing; TCP does not lose data; the loss is upstream, consistent with Alpaca's documented buffering for slow clients, without a disconnect). They were not the opening cross (IEX runs no opening auction for SPY/SPCX; the first print 137.01 at 14:30:00.153 is the bar's open), not a condition code, not the minute boundary, not the back-fill boundary. SPY's 23 cannot be located by id (its IEX ids are global, not a per-symbol count); the same window is assumed.
- Fixture `tests/fixtures/alpaca-open-minute-2026-11-02.json` holds the minute (prints as `[sourceUs, price, size, rawCodes, exchange, tape, tradeId]`, the provider bar from the `MB` line with the trade count from the log line, the last id before the open).

## 3. Changes

- `server/desk/schwab.mjs`: `previousTradingDate(ms)` (session calendar), `resolvePreviousClose({ today, prevDate, history, daily, quote })` (pure, exported), per-symbol inputs kept in `this.pc`; `level1` feeds the quote's closePrice, `previousClose()` Schwab's dated value, `bars()` (daily) the last completed daily bar; `emitPreviousClose` sends the `SP` line only when the value or date changes. `docs/LIVE_PROTOCOL.md#schwab-previous-close` states the rule and its limit. `src/desk/dom.ts` unchanged (it already uses a dated prior close before the trading date).
- `server/desk/alpaca.mjs`: `minuteAgg()` keeps `{ v, n, x }` per minute (x = prints the condition rule excluded, counted in `notCounted`); `barCheckReason()` (pure, exported) words the difference; `bar()` logs it and records `desk.excluded` and `why` in the facts. `docs/ALPACA_MARKET_DATA_REFERENCE.md#bar-cross-check`, `docs/ADAPTERS.md`.
- `server/desk/gex.mjs`: `this.log`, `watchersText()`; `refresh()` logs a board start and stops a board when the Schwab-first path publishes (automatic return, or explicit Schwab mode) and records the Schwab result in `noteKept` (clears the keep); `remove()` logs a kept board; `stopBoards(marketId, except, why)` logs each stop and clears the keep; the capture schedule's stops name their reason. `server/desk/service.mjs`: `client.label` ("client #N (connected hh:mm:ss UTC)"). `src/core/capabilities.mjs`: the Rithmic `greeksOI` text. `docs/OPTIONS.md` "Board life".
- Tests: `tests/desk-schwab-previous-close.test.mjs` (5), `tests/desk-alpaca-open-minute.test.mjs` (4), `tests/desk-gex-board-lifecycle.test.mjs` (3); updated expectations in `tests/desk-alpaca.test.mjs` and `tests/desk-schwab-capabilities.test.mjs`.

## 4. Checks actually run

- Focused: the three new files plus `desk-alpaca`, `desk-schwab`, `desk-schwab-capabilities`, `desk-schwab-book-makers`, `desk-gex`, `desk-gamma-chain-pieces`, `desk-dom-step6b`, `desk-reference-step10a`, `desk-replay-causal`: 107 tests, 107 pass. `tsc --noEmit` clean. `scripts/ci/check-doc-links.mjs`: 0 broken.
- Expected values: the previous-close cases are worked by hand in the test (Monday with Schwab answering Thursday → Friday's close dated Friday, first from the quote and then from the daily bar; Tuesday keeps Schwab's value even when the quote differs by a cent; ES settlement dated October 30 on the Monday session); the opening-minute figures come from the fixture sums and the log line of the day, and the 73 gaps from the id arithmetic, not from the code; the board rules from docs/OPTIONS.md §9 on a stub desk service whose subscribe/unsubscribe record is checked.
- Local gate and independent review: on the PR (gate summary and review comment on the exact head).

## 5. Limits

- The streamer's previous-close field is dated by the calendar, not by Schwab; if Schwab rolled it to today's close after the bell before any dated value was known, the DOM would carry today's close under the previous date until a dated value arrives. The daily bar and Schwab's dated value both beat it when known, and the DOM header is seen with a chart open in practice.
- The 73 / 23 undelivered prints are not fetched back. The desk's REST back-fill (merge by trade id) could recover a short minute, triggered by the bar check — a change in `server/desk/service.mjs` history windows, the recovery path, so a high-risk change for Kevin's wave decision. Proposed as a follow-up; not built.
- Which page held the NQ gamma watch on Sunday evening is still unknown; the new log line answers it next time (the board-start line names the client and its connect time; the client label is a connection number, not a page name).
- Not seen in a browser: the live desk runs `main`.

## 6. Desk checklist (after the install, parent session)

1. DOM header on `schwab|US:SPY` and the chart's "vs prev close": the same date and close. On a Monday the date is Friday's.
2. `runtime/desk/server.log`: the next "alpaca bar check" line ends with a reason ("… the stream did not deliver …" or "… excluded by the condition rule …").
3. A gamma panel on `rithmic|CME:NQZ6` with mode `auto` while Schwab is connected: no "board started" line; with mode `cme`: one "board started … mode cme; watched by client #N" line, and a "board stopped … no longer watched" line when the panel closes (or "kept for the capture schedule" when its own result was in use).
4. `runtime/live-store/<day>/rithmic/CME_NQZ6_C…` files: none on a day with no `cme`-mode watch and no Schwab outage.
