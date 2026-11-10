# Batch `feat/residuals-final` — the last wave-6 code residuals (October 22, 2026)

Started from main d33d14a (replay engine v12). **Offline-verified only** (Node tests on the in-process fake DOM, typecheck, build): no desk, browser, recording or live check. No replay-engine change: `REPLAY_ENGINE_VERSION` stays 12 (fingerprint unchanged).

## What changes for Kevin

- **Deep Delta** on a chart and in the DOM strip offers the **Order** unit (resting liquidity added − pulled, from the per-order MBO feed). Without the feed the pane / strip says why.
- **Option panes** (Call/Put Volume, OI, Summary, Summary GEX) on a chart that shows earlier days now draw those days from TradeDesk's own chain captures (live and replay charts); a replay chart's panes never show samples after the replay clock.
- **Option alerts on replays** (study alerts on an option pane, Pattern Builder rules with option inputs) are accepted; they read the replay day's captures up to the replay clock.
- **Grains and YM charts** draw their own session lines, resets, trade dates and IB / TPO windows (grains 19:00 / 13:20 CT; YM on CME equity hours) — as the hub already did.
- **Chart settings → Auction prints in the footprint and volume profiles:** include (default) / exclude. TD Pace & Pressure, Volume/Delta Sprint and Speed of Tape take the same setting.
- **Chart menu → Overlay symbol…**: a second instrument on the chart — % change, indexed, mapped by ratio, own price scale or mapped by a stated FX rate.
- Diagnostics' event-loop row now shows the hub metrics' figures (one measurement for both routes).

## Items

| # | Item | Rows | State | Notes / reason left |
|---|---|---|---|---|
| 1 | Deep Delta "Order" selectable on chart and DOM | F08.05, E01 | **Done** | `DEEPDELTA_UNIT_OPTIONS` (study-defs), DOM `ddUnit`; feed demand renewed per calculation; feed messages redraw (book-study throttle). **Pattern Builder** still refuses Order (`pattern.mjs`, not this lane). |
| 2 | Option lower panes on replay and past-day charts | F14.07, E32, E33 | **Done** | replay charts already watched the replay series (hub2); earlier days: chart → `host.optionHistory` → `gex-series`, `joinOptionSeries` capped at the clock |
| 3 | Server option alerts on replays | F15.04, 7b | **Done** | `normaliseRule` / `upsert` no longer refuse; `GexService.replaySeriesNow` loads for the alert engine; `ruleContext` caps rows at the replay clock |
| 4 | Chart session calls use the session group | F18.01 | **Done** | `Chart.sessKey()` in every session call (lines, resets, trade dates, period bars, countdown, IB, TPO, layouts, readout) |
| 5 | Auction-print include/exclude in chart profiles, footprint, own flow studies | F18.02 | **Done (part)** | footprint (incl. size filter), profile columns, VP studies, session / range layouts, own Pace / Sprint / Speed / Speed-instant. Not: the chart's built-in `vwap` overlay (the library VWAP has it), TPO (time-based), DOM columns, Stop Spotter / E19 (signals, not prints) |
| 6 | Overlay Symbol | Overlay Chart/Symbol, F17.05 | **Done** | `overlay-symbol.ts` on `core/overlay.mjs`; price-pane line (or own scale), label with anchor / factor / rate. Limits below |
| 7 | MBO-derived per-bar series as chart study inputs | F08.02 | **Already done** | by `feat/residuals-chart2` (`mbo:` sources, `mboSeries`; its F08.02 test) — nothing added |
| 8 | One event-loop measurement | — | **Done** | `HubMetrics.loopFigures()` (its per-minute histogram); `observability({ metrics })` reports it; hub.mjs passes `hubMetrics` (one argument); both routes kept |
| 9 | Partly-held history group rule | LIVE_PROTOCOL | **Done** | kept the desk's subset rule ([DEFINITIONS H1](../DEFINITIONS.md#history-partly-held)); LIVE_PROTOCOL and the acceptance reader now agree with `planHistory`; **no engine bump** (planHistory unchanged) |

## Changes (by file)

- `src/desk/chart/study-defs.ts` — `DEEPDELTA_UNIT_OPTIONS`; `deepDeltaConfig` takes every `DEEPDELTA_UNITS` value.
- `src/desk/panels/dom-panel.ts` — strip unit list incl. Order, `ddUnit`, the strip draws the reason when the calculation throws.
- `src/core/deepdelta.mjs` — the Order unit renews `tape.wantOrders()` on every calculation (before, only while no feed was present: a feed in use was dropped by the store after 2 minutes).
- `src/desk/chart/chart.ts` — `studiesRead('orders')` + `ordersVersion` in `bookStudyRefresh`; `sessKey()` in the session calls; `fpBars()` / `fpTape()` / `sessionColumnProfile()` for auction exclusion; option panes join `host.optionHistory`; `drawOverlaySymbol` / `overlayNow`; host hooks `optionHistory`, `overlayStore`.
- `src/desk/chart/auction-bars.ts` (new) — `barsWithoutAuctions`, setting reader; `src/desk/chart/overlay-symbol.ts` (new) — alignment, mappings, labels; `src/desk/chart/options-chart.ts` — `optionPastRange`, `joinOptionSeries`; `src/desk/chart/types.ts` — `auctions`, `overlay`.
- `src/desk/panels/chart-panel.ts` — `gex-series` requests for earlier days, overlay store watch and *Overlay symbol…* dialog, auction setting in Chart settings.
- `src/core/ownflow.mjs` — `auctionMaskedTape` (one view per scanner, advanced in place), `studyTape`, `auctions` on Pace / Sprint / Speed / Speed-instant (stripped before the trackers; status names how many were found); `src/core/ownstudies.mjs` params, `src/core/studylib.mjs` `VARIANT_PARAMS`, `src/core/flow-inputs.mjs` passes `auctions` to the instant series (rules).
- `server/desk/alerts.mjs` — replay option rules accepted; `capOptionSeries`, `replayClockMs`; `src/core/rule-inputs.mjs` `OPT_REPLAY_REASON` reworded (now: no series yet on this replay).
- `server/desk/gex.mjs` — `seriesOf` for replays through `replaySeriesNow` (series reads only).
- `server/desk/hub-metrics.mjs` `loopFigures()`; `server/desk/observability.mjs` no own histogram, reads `metrics`; `server/hub.mjs` passes `metrics: hubMetrics`; `src/desk/panels/misc-panels.ts` names the window.
- `scripts/acceptance/lib/recording.mjs` — partly-held groups: drop matching rows as planHistory does, then the same bounded subset search.
- Docs: DEFINITIONS (new section), LIVE_PROTOCOL back-fill paragraph, OPTIONS §15, PATTERN alerts, SESSIONS groups / auction prints, STUDIES Deep Delta Order, REFERENCE overlay.

## Definitions written ([DEFINITIONS #residuals-final](../DEFINITIONS.md#residuals-final))

H1 partly-held history group (why the subset rule), H2 option panes over earlier days, H3 replay option alerts, H4 chart session group, H5 auction prints in the chart and own flow studies, H6 Overlay Symbol, H7 Deep Delta Order in the forms — each with its validation example (used by the tests).

## Checks actually run (cloud container, Linux, Node 22.22)

- `npm run typecheck`: 0 errors. `npm run build`: built (chunk-size warning only).
- `tests/desk-residuals-final.test.mjs` (new): 13/13. **Revert check** — 16 single mutations of this batch's source changes, each run against the new file, each make a test fail (a 17th, removing the overlay alignment's extra `≤ clock` guard, changed nothing: the newest bar's end already excludes later prints):

  | Mutation (reverted to the earlier behaviour) | Failing test(s) |
  |---|---|
  | Order dropped from the chart unit list · feed messages not in the book-study refresh · DOM `ddUnit` without Order | 1 · 1 · 1 |
  | Feed demand renewed only while no feed | 2 |
  | `joinOptionSeries` without the clock cap · chart pane without the join | 3 · 4 |
  | Replay option rule refused again · alert context not capped at the replay clock · gamma replay reader not capped | 5 · 5 · 6 |
  | Chart session memo with the bare exchange | 7 |
  | Auction prints not subtracted from bars · masked view without the cancelled flag · footprint tape path without the mask | 8 · 8, 9 · 8 |
  | Overlay alignment reading prints after the clock | 10 |
  | Observability not reading the hub metrics | 12 |
  | Reader without the subset insert | 13 |
- Full `npm test`: 1,176 tests, 1,164 pass, 12 fail — exactly the known guarded-environment ones (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); the engine lock passes at v12; `tests/desk-replay-causal.test.mjs` passes. Before the two pinned assertions were updated the same run had 14 failures (those two).
- Existing tests changed (not only extended), because the items overturn what they pinned: `tests/desk-deepdelta.test.mjs` (Order now kept by the chart form) and `tests/desk-pattern-step7b.test.mjs` (a replay option alert is now accepted). One assertion each.

## Limits

- Offline only: no browser rendering, no desk or recording check.
- Deep Delta Order: not in Pattern Builder; results depend on the order feed's coverage (from the moment a window asks).
- Option panes: earlier days only where TradeDesk captured chains; at most the 3 days before the clock's day; the live near-ATM volume subset is not joined to past chain samples.
- Replay option alerts: until the gamma service has loaded the replay series the input is unavailable (stated once in server.log); the series is reloaded when it is a minute behind the replay clock.
- Auction exclusion: candles, the built-in VWAP overlay, TPO, DOM columns and signal-based studies are unchanged; needs the exchange calendar (none identified without it).
- Overlay Symbol: the overlay's values come from its store's tape (session tape and back-fill), not its history bars: earlier bars of a multi-day chart stay empty; the line is not part of the price auto-scale; a replay chart overlays only a market of the same replay; % change / indexed / ratio coincide on the price scale by construction (the label gives each mode's numbers).
- Event loop: Diagnostics now reports "this minute so far" (and the last minute's max) rather than "since the last read".

## Desk checklist (≤ 10, 2026-10-12 replay unless stated)

1. ESZ6 chart, Deep Delta with unit Order: values appear after a few seconds; with MBO off the pane says why. DOM strip the same.
2. Replay chart over 2026-10-12 with the chart scrolled back one day and Call/Put OI pane on: earlier-day samples drawn only if captures exist; nothing after the replay clock.
3. On that replay: Alert on a study → Option Summary below −0.1 → saved (not refused); server.log has no option-input error once a capture exists.
4. ZCZ6 chart (if subscribed): session line at 19:00 CT, not 17:00; YMZ6 at 17:00.
5. ESZ6 footprint, Chart settings → Auction prints Exclude: the 17:00 CT opening-auction bar's no-side volume drops; Include restores it.
6. Speed of Tape with Auction prints Exclude: status names the prints found.
7. Chart menu → Overlay symbol… → NQZ6, % change: an orange line over ES with the anchor time and NQ/ES % in its label; Own price scale shows NQ's own high / low.
8. Diagnostics: event-loop row "… this minute so far · last minute max …"; `GET /api/desk/metrics` still answers.
9. `npm run acceptance:run` on 2026-10-12: RP-TAPE equal row for row (the reader now inserts the same subset as the desk where groups are ambiguous).
10. No console errors on any of the above.
