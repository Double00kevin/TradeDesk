# `fix/server-residuals` — server-side items other batches left (October 22, 2026)

Branch from main 1a53d2f (replay engine v10), October 22, 2026 (cloud session, offline only: no provider call, login, account action or data spending; synthetic fixtures). **Replay engine v11.** Offline-verified only: no browser, desk, recording or live acceptance is claimed.

## Items

| # | Item (limit it closes) | State | Notes |
|---|---|---|---|
| 1 | Heat columns record MBP vs MBO per level (6c) | **Done** | Columns carry the MBP range `m`; `heatLevelSource`; heatmap `book` projection setting (pure code). The chart's settings dialog has no control for it yet (chart.ts, not this lane). |
| 2 | Server engine, Session stats exchange-value checks, server alert segment resets use the exchange calendar; calendar version recorded (10b) | **Done** | Engine bump v10 → v11. Table version + SHA-256 in keyframe contexts and durable checkpoints. |
| 3 | Schwab /markets live hours in the calendar's provider hook, today…+1 year (Schwab caps + 10b) | **Done for US equities** | Futures groups keep the table (Schwab's futures hours carry no CME merged-holiday rule). Layout as documented, not observed. |
| 4 | Chain captures keep mark and Schwab's quote time; futures-option chains (cme, schwab-fop) in the step-8a store; DEFINITIONS path aligned (11c) | **Done** | `CME-<future>` / `SFOP-<future>` keys; E28 heatmap and as-of chains read them for futures without an ETF or with an options-on-future source. |
| 5 | Live Schwab option subset released when the last gamma view closes (Schwab caps) | **Done** | Re-subscribed from the cached chain when a view reopens. |
| 6 | Tape: aggressor/passive order ids, receive time, condition text to the browser (6a) | **Done (data + detail line)** | Kept for the most recent 50,000 prints per market. Grouping rules in the tape/DOM/bubbles still use time+side (their lanes). |
| 7 | DOM: hub applies MBP updates only after the image; exact gap end (6b) | **Done** | GAP also restarts the MBO rebuild (its image was ignored before). |
| 8 | Band-aware tick tables in the engine price grid (10a) | **Done, grid-preserving** | Grid = gcd of the band increments (= the smallest increment for every fixed-tick and every "multiple" table: digest-identical); bands go on the instrument for band-aware tick counts. The index stays one exact grid. |

<a id="calendar"></a>
## (2) Exchange calendar on the server

- `server/desk/exchange-calendar.mjs` (new, engine source) loads `data/calendar/exchange-calendar.v1.json` and installs it into `src/core/session.mjs` when `market.mjs` (or `alerts.mjs`) loads. Everything on the server that uses the session functions follows holidays, merged holiday trade dates and early closes: market session rollovers (live and replay), provider session values' "current session" check (Session stats' exchange values), pattern/study alert segments (`segmentStart`), GEX days-to-expiry, a new live market's initial session.
- Hand-worked: Thanksgiving 2026 (CME equity: 11-26 merged into trade date 11-27). A print at Thu 18:00 CT stays in the session opened Wed 17:00 CT (2026-11-25T23:00Z) — no rollover at the 17:00 CT reopen; an exchange volume stamped Thu 11:00 CT stays current. The weekday table rolled at 2026-11-26T23:00Z.
- **Detectable edits.** `calendarIdentity(range)` = { table version, SHA-256 of the table text (CRLF → LF), digest of live-provider answers for the range dates }. It is part of every keyframe context (a keyframe from another table or other live hours is a different context, never read) and of every durable replay checkpoint (refused with "exchange calendar changed …" / "written before the server used the exchange calendar" → rebuilt by replay). A table edit needs no engine bump. server.log names the table at start; `status.calendar` carries it. A process that may not read `data/` (the permission-restricted acceptance hubs, `scripts/browser_s00.mjs`) runs on the weekday table, says so ("exchange calendar not loaded (ERR_ACCESS_DENIED): weekday session table only") and has identity version null — its state is never mixed with calendar state.
- **Engine v11** (`REPLAY_ENGINE_VERSION`, keyframes.mjs): v10 keyframes are never resumed. Why: this calendar, plus items 1, 6, 7 and 8 below, change replay state. `exchange-calendar.mjs` and `src/core/calendar.mjs` are now fingerprinted sources.

<a id="heat-source"></a>
## (1) Heat level source

- `Market.heatWindow` returns the MBP range; each fine and coarse column sampled while the MBO book is in use carries `m: [lo, hi]` (null end = that MBP side empty). Rule (unchanged merge, now recorded): a level inside `lo…hi` is MBP (implied included), any other level is MBO; no `m` = all MBP. `m` describes the column's whole decoded state. The browser's own coarse columns copy `m` from the fine column that triggers them.
- `heatLevelSource(column, tick)` (src/core/heatmap.mjs); `readHeatSettings` gains `book: 'all' | 'mbp' | 'mbo'`, `projectColumn`/`aggregate` filter by it per column, the legend states it.

<a id="dom"></a>
## (7) Book image first; exact rebuild end

- `Market.awaitBookImage(reason)`: a `Q` level update is dropped and counted (`counters.droppedBeforeImage`) until the next `QI` image (rows or rp 0). Called for a live subscription, a source stop/reconnect, and every `GAP` (live and replay). A ready book shows state **`rebuilding`** until the image; the flush sends a state change on its own, and `ready` arrives in the same flush as the image's levels — the browser's DOM ends "rebuilding" exactly there (`MarketStore.noteBookState`). `bookRebuilt` = { reason, fromUs, toUs (the image's time), dropped } goes with the snapshot. A browser on an older hub keeps the old counter-based approximation.
- `GAP` also begins the order-book rebuild: before, the MBO rebuild image after a gap was ignored (state stayed ready, so its `I` entries were dropped). An image entry for the same order id at the same side, price and priority keeps the order's first-seen time and largest shown size (src/core/book.mjs).
- Replay: a recorded `GAP` makes the replay wait for its recorded image exactly as live did (tested). A recorded subscription (`HTO subscribe`) does not: the source sends the image first, and a replay range starting after the subscription keeps building the book from updates, as before.

<a id="tape"></a>
## (6) Print source fields

- `T`/`TC` fields 7–10 (aggressor order id, passive order id, condition text, receive time) are kept per print in `tape.meta` (index → [aggressorId, passiveId, receiveUs, condition]) when any is supplied, for the most recent `TAPE_META_KEEP` = 50,000 prints per market; moved by history inserts (both merge paths), kept through checkpoints (entries shared, not copied), in the snapshot (`tapeNotes.meta`) and in each tick (`meta`). The browser store keeps them; `tapeRows` rows carry `meta`; the Time & Sales detail line shows them (`metaText`). No bridge change (the Rithmic bridge already sends these fields; no C# rebuild).
- `stateDigest()` leaves `tape.meta` out (pass-through data no analysis reads; keeps the frozen 9774f8b equivalence proofs comparing analysis state); `metaDigest()` compares it in the new tests.

## (8) Price grid with tick bands

- `priceGrid(INC rows)` → { tick, increments }: tick = greatest common divisor of the band increments on their decimal places; for one increment (every fixed-tick instrument) and whenever the larger increments are multiples of the smallest, exactly the smallest increment used before (bitwise). `increments` (only when there is more than one increment) goes on the instrument; `tickTable(inst)` reads it, so 10a's band-aware tick counts/values apply wherever the browser uses `tickTable(inst)`. Before, a table like 0.005/0.015625 put 0.0625 at tick 12.5 → 13 = 0.065 (a wrong price); now 0.000625 grid, exact.

## (3) Schwab live hours

- `SchwabHoursProvider` (schwab.mjs): `hoursFor('us-equities', date)` from fetched `GET /markets` days (today…+365), synchronous; an unfetched date answers "no answer" (table) and is queued (one request at a time, ≤ 20 a minute; today + 7 days prefetched each minute). Equity `EQ`: closed weekday → closed; 09:30–16:00 ET → normal; earlier regular end → early close (post end = late close); other → modified. Installed on the server calendar while Schwab is connected (`DeskService.useSchwabHours`), removed when it stops; `status.calendar.live.rows` carries the answers; the main desk page installs the same rows (`applyHubCalendar`). `Calendar.near` keeps its cheap test for groups the provider does not cover.

## (4) Chain captures

- `normaliseChain` reads `quoteTimeInLong` per contract and the chain's quote time (underlying `quoteTime`, else the newest contract time, with its basis); packed chains (v1, fields listed per capture, older captures still unpack) add `mark` and `quoteTime` per contract and `quoteTime` per chain. `capturedAt` stays the receive (as-of) time.
- Futures-option chains: `GexService.captureFop` saves an ok cme / schwab-fop chain at most once a minute per future and source under `CME-<future>` / `SFOP-<future>` (never from replay). `captureKeyFor` picks the store for E28 (`heatmapFor`) and as-of chains (`chainFor`): ETF/stock (projected by ratio) unless the market's gamma source is options on the future or it has no ETF; futures-option captures use no ratio. DEFINITIONS E28 now names the real store.

## (5) Live option subset

- `GexService.remove` → `releaseUnwatchedLive()`: every subset whose symbol no watched market uses (its ETF/stock or its result's index chain) is released and dropped. `chain()` re-subscribes from a cached chain when a view opens again.

## Changes (files)

server/desk: `exchange-calendar.mjs` (new), `market.mjs`, `service.mjs`, `alerts.mjs`, `keyframes.mjs`, `checkpoint.mjs` (shared Map values), `history-merge.mjs` (meta moves), `gex.mjs`, `schwab.mjs`. src/core: `session.mjs` (comment), `calendar.mjs` (provider `covers`, cache clear on live change), `tape.mjs`, `book.mjs`, `heatmap.mjs`, `heat-view.mjs`, `tapeflow.mjs`, `reference.mjs` (tickTable reads `inst.increments`), `gex.mjs` (pack fields). src/desk: `store.ts` (meta, book state, coarse `m`), `calendar-install.ts` + `main.ts` (hub live hours), `tape-panel.ts` (detail line text only). Docs: DEFINITIONS (E28 capture store), SCHWAB reference (§10.4 hours use, §13 #19). New: `tests/desk-server-residuals.test.mjs`, `scripts/bench/replay-digests.mjs`. Not touched: chart/*, dom-panel.ts, mbo-panel.ts, pattern.mjs, ownstudies.mjs, PROJECT.md, the C# bridge.

## Checks actually run

- `npm run typecheck`: 0 errors. `npm run build`: passes (existing chunk-size warning).
- `tests/desk-server-residuals.test.mjs`: 13/13, hand-worked values (Thanksgiving sessions; MBP range 100…105 with MBO 95/110; dropped-update counts and rebuild times; meta index shifts; gcd grids 0.05 / 0.000625 and 2.90→3.20 = 4 band ticks; Schwab 13:00/17:00 early close; GEX tile 0.05×100×1000×70² = 24,500,000).
- **Reverted-change checks** (each change undone in a copy, the new test file run): server calendar not installed → 2 fail; no `m` → 1; Q applied before the image → 2; GAP without MBO rebuild → 1; no print fields → 1; grid = smallest increment → 1; Schwab hours never installed → 1; no mark/quote time → 1; subset kept → 1; rebuild resets order age → 1; futures-option chains not captured → 1; checkpoint without calendar accepted → 1.
- **Replay digest comparison** (`scripts/bench/replay-digests.mjs`, run on this branch and on main 1a53d2f; SHA-256 of `stateDigest()` per fixture/instrument/time, full and with this batch's new fields removed): see the table below.
- Full `npm test` (after `npm run build`): 924 tests, 912 pass, **12 fail — exactly the known guarded-environment failures** (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). For reference, main 1a53d2f in this container: 911 tests, 15 fail (the same 12 plus the three launcher tests 'ordinary launcher stays offline…', 'shared mode refuses…', 'an occupied selected port…', which passed on this branch's run — environment). After the full run only comments changed (engine fingerprint re-recorded); the lock, causal, keyframe and new tests were re-run: 24/24.
- `tests/desk-replay-causal.test.mjs` and the engine-lock test (v11) pass; `tests/desk-backfill-equivalence.test.mjs` (frozen 9774f8b engine, 200 seeds and the replayed day) passes.

**Replay digests, this branch vs main 1a53d2f** (synthetic fixtures; 25 instrument × time states; "full" = the whole `stateDigest`, "without new fields" = minus heat `m`, `bookWait`/`bookRebuilt`, `counters.droppedBeforeImage`, `inst.increments`; `tape.meta` is never in `stateDigest`):

| Fixture | States | Full | Without new fields | Why |
|---|---|---|---|---|
| Simulator 2026-10-06, 45 min, no gap | 6 | differ | **identical** | only the heat columns' `m` (MBO in use) |
| Simulator 2026-10-06 with trade corrections | 4 | differ | **identical** | same |
| Simulator with a GAP + fresh images at 13:15 | 4 before / 4 after the gap | differ | identical before; after: the same levels and sizes in every heat column, one delta column's entries in another order | the order book's rebuild image is now applied (its level maps are rebuilt, so first-appearance order changes); orders, sizes, ages identical |
| Simulator on Thanksgiving 2026-11-26 22:50Z–23:20Z (CME 17:00 CT reopen) | 2 before / 4 after 23:00Z | differ | identical before 23:00Z; after: session start, session base, VWAP sums differ | **intended**: the calendar keeps the merged holiday session (no rollover at 17:00 CT) |
| Hand-built variable-tick instrument (0.005 / 1/64 bands) | 1 | differ | differ: grid 0.000625, prices exact | **intended**: main put 0.0625 at tick 12.5 → 13 (0.065) |

The frozen-engine proofs (`tests/desk-backfill-equivalence.test.mjs`, main 9774f8b's Market verbatim, 200 seeds + a replayed 520,000-line day) pass unchanged: no GAP, no holiday, fixed ticks.

## Limits

- Offline only; no desk, browser, recording or live check. Schwab /markets equity layout, `quoteTimeInLong` units and Rithmic order-id coverage are as documented, not observed.
- The chart's heatmap settings dialog has no "book" control (chart.ts lane); the projection exists in heat-view.mjs and is used once a setting carries `book`. HEATMAP.md line "A column does not record which levels…", DOM.md's "hub still applies MBP updates before the first image" and "rebuilding ends at the first book update", TAPE.md's "no order ids reach the browser" and SESSIONS.md's "the desk server still uses the weekday table" are now out of date — those docs are other lanes; update them at merge.
- Tape grouping (orders, Big Trades, bubbles) still groups by exchange time and side; the ids are in the browser now, but switching those rules belongs to the tape/DOM lanes. Print fields are kept for the last 50,000 prints per market only (older: "not supplied (or older than the prints kept)"); a 50,000-entry snapshot list is serialized in one piece.
- Live hours answer US equities only; CME groups keep the checked-in table (no merged-holiday rule in Schwab's futures hours). A live answer that arrives later changes keyframe contexts of replays whose range touches that date (they rebuild, never resume stale state).
- Replay still builds the book from updates when its range starts after the subscription image (unchanged; no image exists in range). After a source stop live waits for the image; a replay cannot see a source stop (not recorded).
- Variable ticks: the engine index stays one exact grid (gcd); the heat window (±400 index units) and tick-distance study parameters are in grid units, not band ticks.

## Desk checklist (≤ 10, 2026-10-12 replay unless stated)

1. Start the desk: server.log shows "session rules: exchange calendar v1 (2026-10-22) sha256 …"; a v10 keyframe is not used (first seek of a range is cold once).
2. Reopen the saved 2026-10-12 replay: it is rebuilt once ("written before the server used the exchange calendar"), then resumes normally.
3. ESZ6 replay DOM/heatmap: identical to before apart from timing; no "rebuilding" outside a recorded GAP.
4. Live Rithmic ES: DOM shows the book after subscribing; Instrument stats/status counters show `droppedBeforeImage` only if updates came before the image.
5. Time & Sales: select a live ES print → detail line shows aggressor/passive order ids and receive time.
6. Gamma panel on a CL future with "options on the future": after 2 minutes, E28 heatmap shows futures-option buckets (CME-CLZ6 captures in runtime/options-chains).
7. Close the last SPY/QQQ gamma view: server.log/streamer stops LEVELONE_OPTIONS for that subset; reopen → it resubscribes within a chain poll.
8. With Schwab connected: Diagnostics/status `calendar.live.rows` lists today … +7 days; a US stock chart on an early-close day shows the early close.
9. A gap (if one occurs live): DOM "rebuilding — waiting for the new book image" ends exactly when the image arrives.
