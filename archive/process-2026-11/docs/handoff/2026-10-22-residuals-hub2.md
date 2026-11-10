# Batch `fix/residuals-hub2` — hub/server residuals (October 22, 2026)

Branch `fix/residuals-hub2` from main 6a1e265 (replay engine v11 → **v12**). Offline only: synthetic fixtures, fake sources, no provider calls, no desk or browser check. Built by one lead session plus three delegated sessions (options; journal + seek index; sessions + auction prints) whose work was merged and re-checked here.

## What changes for Kevin

- Studies that need individual orders now get them: TD Wall says *pulled (MBO)* only when orders were cancelled rather than filled, TD Reload marks a reload *refresh* when the same order id came back, and the Liquidity Scan's minimum order age works (it was refused). The desk asks the hub for this feed only while such a study runs.
- A trade bust or correction now revises the order-flow signals built from that print (*revised (correction)* / *withdrawn (correction)*); the cumulative iceberg/stop pane, Stop Spotter and the MBO panel's inspection show it.
- Book images and MBO rebuilds restart the book studies at the right column on the desk (not only in tests).
- Connection → **Signal detection…** sets sweep levels, stop-run ticks, absorption, iceberg and synthetic-iceberg parameters (defaults unchanged). Synthetic (new-id) icebergs are a new, labelled hypothesis, off by default.
- Option chains keep being captured every minute while the desk runs; option panes for replays and past days come from TradeDesk's own captures (one chart-panel line enables them on replay charts — see item 5).
- Corn/soy/wheat contracts use grain hours (19:00 CT open, 13:20 CT close, 07:45–08:30 break); YM uses CME equity hours.
- Session stats can exclude auction prints; damaged recording hours resume from an index; the journal keeps Pattern Builder costs and archives originals over 8 MB.

## Items

| # | Item | Rows | State | Notes / reason left |
|---|---|---|---|---|
| 1a | Per-order MBO events to the browser (adds/changes/deletes, ids, ages, fill/pull split), bounded window, subscribe-on-demand | E10, E15, E16, F13.03, F13.04 | **Done** | `server/desk/order-feed.mjs`, `src/core/orderfeed.mjs`, `orders-watch` / `orders-unwatch`, store `wantOrders()` |
| 1b | TD Wall MBO pull rule | E10 | **Done** | MBO where the feed covers, MBP before (status says which) |
| 1c | TD Reload "refresh" | E15, F13.03 | **Done** | same-id re-add of an order removed in the removal second; band counts |
| 1d | Liquidity Scan minimum order age | E16, F13.04 | **Done** | orders resting ≥ age (since add / priority change); unknown outside the feed |
| 1e | Deep Delta "Order" unit | F08.05, E01, F15.03 | **Partly** | calculation built and tested (`deepDelta(..., {input:'order'})` reads `tape.orders`); **not selectable**: the chart (`study-defs.ts` unit list + `deepDeltaConfig`), DOM (`dom-panel.ts` ddInput) and Pattern Builder (`pattern.mjs` DD.inputs / validation) are other sessions' lanes and existing tests pin "Order not offered" (desk-deepdelta 130, desk-pattern-deepdelta 173). Each needs `order` added to its list. |
| 2 | Signals revised by trade corrections | E19, F13.02, F13.06 | **Done** | rules v3; E19 rebooks; Stop Spotter lists withdrawn; inspection shows revisions |
| 3 | Book images / MBO rebuilds marked in heat columns | E15, E16, E20 | **Done** | column `i`; Wall/Reload/Scan/Tracker, Pace/Sprint gaps and TD Regime restart there |
| 4a | Synthetic (new-id) iceberg detection, definition first | F13.01, E14 | **Done** | [DEFINITIONS #td-synthetic-iceberg](../DEFINITIONS.md#td-synthetic-iceberg); off by default (see limits) |
| 4b | Absorption / sweep / stop-run parameters user-settable | E17, E18 | **Done** | `settings.signals`, Connection → Signal detection…; defaults unchanged |
| 5a | Chain captures on a schedule while the desk runs | F14.13 | **Done** | every 15 s tick, ≤ 1 request per symbol per minute, ≤ 6 scheduled symbols (OPTIONS §9) |
| 5b | Option panes for replay and past days from captures | F14.07, E32, E33 | **Partly** | server done (`gex` result `series` capped at the replay clock; `gex-series` for past days); replay charts start watching gamma with an option pane (`chart-panel.ts` one line, made here); past days on a live chart need the chart to call `gex-series` (chart lane) |
| 5c | Futures-option series stored | F14.07, E32 | **Done** | `CME-` / `SFOP-` captures seed the series |
| 5d | Summary series from stored captures | E33 | **Done** | the day's captures, not only the first chain |
| 5e | 7b option rule inputs | F15.03 | **Partly** | Pattern Builder reads a replay's series when loaded (`backtest-panel.ts`); server option alerts on replays still refused (existing test pins it) |
| 6 | CBOT grains / YM session groups and grain hours | F18.01 | **Done** | calendar table v2; hub markets use the group; the chart's own session calls (`chart.ts`) still pass the bare exchange (chart lane: grains' 13:20/19:00 labels in the chart need `sessionKey`) |
| 7 | Variable ticks: heat window and tick-distance parameters in band ticks | F17.02 | **Done** | heat window ±400 band ticks (server); Wall, Reload, Scan, Tracker, Pace, Stop Spotter distances in band ticks; TD Regime takes `bands` but its chart caller passes none (chart lane) |
| 8a | Damaged segments get a seek index | F15.06 | **Done** | `<segment>.pieces.json` restart points of the piece reader |
| 8b | Older-code indexes rescanned once when stale | F15.06 | **Done** | stale = no `checked` stamp and a zero tail ≥ 32 bytes |
| 9 | isAuctionPrint wired | F18.02 | **Partly** | Session stats (include/exclude, counts), study param `auctions` on VWAP / Speed of Tape; chart profiles, footprint and own flow studies do not offer it |
| 10a | Journal keeps the costed parts of "Send to journal" | F15.05 | **Done** | per-hit costed fills, fees, value; shown as a hypothetical block |
| 10b | Originals over 8 MB archived in chunks | F16.02 | **Done** | 4 MiB chunks with SHA-256, ≤ 256 MiB, write-once, byte-identical |

## Changes (by area)

- **Order feed (item 1).** Hub `OrderFeed` hooks `Market` (OrderBook events, passive-id fills, MBO rebuild) without being replay state (left out of checkpoints and `stateDigest`). Rows `[seq, op, t, id, side, tick, size, qty, fill, pull, since]`; a decrease takes the fills seen for that order since its previous decrease, a fill arriving ≤ 1 s after its decrease moves pull to fill, rows are released only when the data clock is 1 s past them, so a sent row never changes. `DeskService`: `orders-watch` (window: base book + rows), per-flush rows, reset on a rebuild / replaced replay market / backlog, `orders-unwatch`. Browser `MarketStore.wantOrders()` subscribes, `Stores` drops a feed after 2 minutes without a request; `OrderMirror` / `OrderCursor` rebuild the resting orders at any time in the window. `ColumnLoop` waits for the feed's complete rows before applying a column inside its coverage.
- **Corrections (item 2).** `SignalEngine` remembers the last 65,536 prints with a trade id and the sweep group / absorption flow / passive order each fed; `Market.applyCorrection` calls `correct()`. Revised: `revisions` [[at, size]], `detail.status`; withdrawn: `withdrawn` = at; reinstated by a later correction; `detail.stopRunWithdrawn` when a sweep no longer clears the prior extreme. The correction log entry lists `signals`. `cumulativeIceStop`, `stopSpotter`, `signalEvidence` read them; models v3 wording.
- **Images (item 3).** `Market.markImage` on an applied `QI` image (1) and at `DE` (2); the next fine and coarse columns carry `i`; the browser's derived coarse columns OR the fine marks; `ColumnLoop`, `heatGaps(…, {images:true})` (own studies only; the heatmap coverage view unchanged) and the regime tracker restart there.
- **Detection (item 4).** `SIGNAL_DEFAULTS` gains `stopRunTicks` 1 (same rule as before), `synthetic` false and the synthetic window/ratios/replacements; `server/desk/signal-settings.mjs` validates (`settings.signals`); live markets get the new options at once, replays keep the options they were opened with (`r.opts.signals`, in the keyframe context). Dialog: `signalSettingsDialog` (misc-panels.ts).
- **Band ticks (item 7).** `gridBands` / `bandOffset` / `bandTicks` in `src/core/instrument.mjs` (integer grid arithmetic; identity for fixed tick).
- **Delegated items** (merged unchanged except as noted): options (`server/desk/gex.mjs`, OPTIONS §9/§14/§15), journal (`journal-store.mjs`, `journal.ts`, `journal-panel.ts`, `backtest.ts`; JOURNAL, BACKTEST), seek index (`seek-index.mjs`, `recovery.mjs` hooks, `recorder.mjs`; LIVE_PROTOCOL recording recovery), sessions/auctions (`session.mjs` `sessionKey`/groups, `calendar.mjs`, calendar v2 JSON, `auctions.mjs`, VWAP/indicators/studylib params, Sessions and Stats panels; SESSIONS). Lead follow-ups: `market.mjs` uses `sessionKey` (grains on the hub), `chart-panel.ts` watches gamma on replay charts with an option pane, `backtest-panel.ts` reads a loaded replay series, `OPT_REPLAY_REASON` wording.
- **Engine v12** (`server/desk/keyframes.mjs`): new fingerprint because `market.mjs`, `signals.mjs`, `instrument.mjs`, `session.mjs`, `calendar.mjs`, `recovery.mjs` and `buildReplay` changed: image marks and signal revisions are new replay state, the keyframe context's signal options gained fields, grain/YM sessions and the heat window on variable-tick instruments change state; fixed-tick, correction-free replays are digest-identical apart from the `i` marks (below).

## Definitions written

- [TD Synthetic Iceberg](../DEFINITIONS.md#td-synthetic-iceberg) with its validation example (A filled out; B, C new ids → signal at 1.30 s, size 20 → 27) and fail cases; the F08.05 default row points at the built Order unit.
- Rules: [LIVE_PROTOCOL order events](../LIVE_PROTOCOL.md#order-events), [HEATMAP corrections](../HEATMAP.md#corrections) and image marks, STUDIES (Wall/Reload/Scan/Order), OPTIONS §9/§15 (capture schedule, replay series), SESSIONS (groups, auction prints), JOURNAL (costed, chunked originals), BACKTEST, LIVE_PROTOCOL recording recovery (piece index, stale rescan).

## Checks actually run

- `npm run typecheck`: 0 errors. `npm run build`: built (chunk-size warning only).
- `node --test tests/desk-residuals-hub2.test.mjs`: 21/21. **Revert check:** 15 single mutations of this batch's source changes (correction revision, correction log, image marks, tracker restart, synthetic iceberg, late-fill reconcile, Wall MBO rule, Reload refresh, Scan age, Order unit, band heat window, grain session, live settings, Stop Spotter withdrawn sizes, stop-run ticks) each make it fail (1–4 tests each).
- Delegated: `tests/desk-options-hub2.test.mjs` 9/9 (9/9 fail with gex.mjs/service.mjs from main); `tests/desk-journal-hub2.test.mjs` 4/4 and `tests/desk-seek-index-hub2.test.mjs` 5/5 (0/9 pass on main with the new constants stubbed); `tests/sessions-hub2.test.mjs` 7/7 (six single mutations each fail).
- **Digests** (`scripts/bench/replay-digests.mjs`, this checkout vs main 6a1e265; the script's comparable view now also drops heat `i`): plain, gap, Thanksgiving and variable-tick-bands fixtures — comparable digests identical at every position (full digests differ only by `i`); corrections fixture — differs by design: correction log entries list the signals they revised, signals carry revisions/withdrawals, and iceberg fill totals use corrected values (one more native iceberg on ES and NQ, NQ's first iceberg emitted at 8 instead of 9).
- Existing tests changed (not only extended): `tests/desk-backfill-equivalence.test.mjs` — the current market is compared with the frozen 9774f8b engine with `signals.corrections: false` and without heat `i` marks (the reference predates both; nothing the merge does is excluded); the delegated sessions work changed calendar-version literals 1 → 2 in `desk-server-residuals.test.mjs` and `desk-sessions-step10b.test.mjs` (table v2).
- `tests/desk-replay-causal.test.mjs` and the engine lock (v12) pass.
- Full `npm test`: 1,028 tests, 1,016 pass, 12 fail — exactly the known guarded-environment ones (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); the engine lock passes at v12.

## Limits

- Offline only; no desk, browser, recording or live check. Whether Rithmic sends the order-book update before or after the trade naming the order is not observed (both orders are handled; a fill more than 1 s after its decrease stays "pulled").
- Order feed coverage starts when a window asks for it (and restarts at an MBO rebuild or replay seek); results before that use the MBP rules, so a seek and a cold run agree only from the feed's start. The last 1 s of rows waits for the data clock (a quiet replay's last second until the next line). Chart studies recompute at the next print (chart lane), so feed arrival alone does not redraw.
- Deep Delta Order unit not selectable in chart/DOM/Pattern Builder (item 1e).
- Corrections: prints without a trade id cannot be corrected (contract); the aggressive-size percentile and signals dropped from the kept 4,000 are not revised; a correction never creates a sweep or absorption afterwards. No current provider sends corrections (Rithmic bridge: none).
- Synthetic icebergs are off by default: on the simulator's random order flow (seed 7, 10 minutes) they chained 658 times beside 353 native/unclassified iceberg signals — different traders' orders chain the same way.
- Settings changes apply to live markets from then on (published signals unchanged); open replays keep their settings.
- Options: replay charts' panes need captures that day; past days on a live chart and server option alerts on replays remain (chart/alerts lanes, existing test); a US stock on the desk is fetched every minute while the schedule is on (≤ 6 symbols, `settings.schwab.chainSchedule`).
- Grain hours are CME Group's published hours, unconfirmed; Thanksgiving Friday's grain open is modelled as 19:00 Thursday. The chart's own session lines still use the bare exchange.
- Auction exclusion: Session stats, VWAP and Speed of Tape only.
- Seek index: the piece index still hashes every byte from the segment start; stale-index rescan catches a zero tail of ≥ 32 bytes only.
- Journal: fills still travel in one save message (≤ 15 MB, refused with the reason above that).
- Item 7: TD Regime's chart caller passes no bands (grid units there).

## Desk checklist (≤ 10)

1. Live ES, chart with TD Wall: status reads "pull rule: MBO from HH:MM:SS UTC"; a pulled wall's label says "(MBO)"; `server.log` clean.
2. Same chart, TD Liquidity Scan with minimum age 5 s: values appear after a few seconds (not "unavailable").
3. Replay 2026-10-12 ESZ6, seek twice: Wall/Reload/Scan redraw from the seek; no console errors; the MBO panel's inspection opens.
4. Connection → Signal detection…: set sweep levels 4, save; new sweeps need 4 levels; "Defaults" restores 3.
5. With no gamma view open for 3 minutes: `runtime/options-chains/SPY/<today>/` gains one file a minute.
6. 2026-10-12 replay chart with Option Summary / Call-Put Volume panes: they fill only up to the replay clock (if captures exist that day).
7. ZCZ6 (if subscribed): chip closed after 13:20 CT and in 07:45–08:30; Sessions panel shows the 19:00 open.
8. Session stats on ESZ6: "Auction prints (TradeDesk rule)" row; *exclude* lowers volume by that amount.
9. Journal: import a CSV over 8 MB → "archiving the original", `journal-imports/<sha>.csv` identical; Pattern Builder costed run → Send to journal shows the hypothetical block.
10. Replay over the damaged 2026-10-12 UTC17 tails, seek past a keyframe inside them: a `.pieces.json` appears under `live-store-derived`; reopen resumes there.
