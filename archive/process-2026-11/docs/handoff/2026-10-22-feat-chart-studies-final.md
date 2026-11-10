# Build batch 2 — `feat/chart-studies-final` (October 23, 2026, cloud session)

Plan: [2026-10-22-remaining-rows-plan.md](2026-10-22-remaining-rows-plan.md) section 3, row 2. Branch from main `feedc75`. Offline only: nothing here is acceptance; the desk steps below decide the rows. PROJECT.md row states are not changed (the PM sets them from desk results).

## Definitions written first (TradeDesk's own; Kevin may change them)

[docs/DEFINITIONS.md#chart-studies-final](../DEFINITIONS.md#chart-studies-final), each with a validation example the tests use:

| Id | Rule | Rows |
|---|---|---|
| F1 `#c7-final` | C7 recording gaps in Auction Gap Tracker (gapped open: not tracked; gap while unfilled: fill unknown, left out of the statistics), Confluence Identifier (VWAP / developing POC / IB left out after a gap; a gapped previous session gives no high / low / profile levels, close kept; naked POCs dropped), Volume Swing (a leg holding a flagged bar: volume, delta, per tick unknown; travel and duration kept) | F08.09, Auction Gap Tracker, Confluence Identifier, Volume Swing |
| F2 `#volume-study` | Volume: value / parts / units; chart pane colour (delta default, side-stacked, direction, plain), no-side include / exclude, simple average; DOM VP column colour (plain / split), no-side, units (contracts / % of session) | Volume (flow), DOM Volume |
| F3 `#overlay-history` | Overlay Symbol values from the overlay's history bars (same window as the chart's own history; close known at the bar's end) before its tape | Overlay Symbol |
| F4 `#tick-history` | Tick history of N earlier sessions (0–5) through `trades` start/end (Rithmic `replayTrades`); **limits: 5 sessions, 1,000,000 prints in all (a session passing the limit is left out whole, with every older one), 300 s per request**; condition trades left out and counted; never merged into the market tape, never recorded; not offered on replay charts | F06.04 |
| F5 `#auction-vwap-dom` | Auction prints (the chart's Exclude) out of the built-in Session VWAP and every VWAP study; the DOM's own setting reads an auction-masked tape in its executed columns, profiles, Big Trades, POC Dynamic, Session Imbalance, Volume Swing, Delta Bar / CVD strips and DOM VWAP | F18.02 |
| F6 `#watchlist-confluence` | Watchlist / scanner "Conf" column: the Confluence Identifier's cluster rule (4 ticks, ≥ 3 types) over the row's settle, open, high, low, VWAP and the market's gamma walls / zero γ; nearest cluster to the last: signed ticks × score, "~" provisional; scanner filter metric "Confluence distance (ticks)" | Watchlist and confluence |

## What was built (files)

| Row | Change | Files |
|---|---|---|
| F08.09, Auction Gap, Confluence, Volume Swing | `auctionGaps`, `confluence` / `confluenceLevels`, `legStats` / `volumeSwingLegs` take the bar gap flags (`barGapFlags`, as the other 11b studies); registry computes pass them; `legLabel` says "recording gap: V and Δ unknown"; **`OWN_STUDIES_VERSION` 2 → 3** | src/core/ownstudies.mjs, tests/desk-own-studies-step11b.test.mjs (version assertion) |
| Volume (chart) | New pure module; Volume pane drawn from it (pane `settings` on the pane entry; auction prints follow the chart setting via `fpBars`); Chart menu → Lower panes → "Volume pane settings…"; inspection hook `canvas.dataset.volumePane` | src/core/volumestudy.mjs (new), src/desk/chart/chart.ts (`drawVolumePane`), types.ts, panels/chart-panel.ts |
| DOM Volume | VP column colour / no-side / units from the DOM catalog settings; `canvas.dataset.domVolume` | src/desk/panels/dom-panel.ts |
| Overlay Symbol | `alignCloses` / `overlayLine` take overlay history bars (`overlayHistory`); the chart requests the overlay store's history with its own days / bar size (`requestOverlayHistory`) | src/desk/chart/overlay-symbol.ts, chart.ts |
| F06.04 | Hub request `tick-history` → `tick-history.mjs` (`earlierSessions`, `TickHistoryRequests`, `tickHistoryRequest`, `TICK_HISTORY_LIMITS`); `service.mjs`: one field, one line in `handle()` (history `T`/`TC`/`HTE` of an open tick request are taken before any market sees them), ACK-refused hook, the request case. Chart: config `tickSessions` (0–5) under "tick data only"; bars built from the returned prints before the session's bars (`tickHistory: true`, `first/last = -1` so no store-tape reader touches them); notes in the chart's marker line; History menu items "Tick data with N earlier sessions…" | server/desk/tick-history.mjs (new), server/desk/service.mjs, src/desk/chart/chart.ts, types.ts, panels/chart-panel.ts |
| F18.02 | Chart: built-in `vwap` (VwapKeeper tape + skip) and `vwapx` (cfg.skip) leave auction prints out when the chart excludes them. DOM: `auctions` setting (catalog dialog), masked tape for Sold / Bought / No side / Last / VP / Δ / profiles / Big / POC / S.Imb / V.Swing / Delta Bar / CVD, DOM VWAP skip rows, footer "auction prints out (n, ct)". `auctionMaskedTape` views gain `lowerBound` (the DOM accumulators seek by time) | src/desk/chart/chart.ts, src/desk/panels/dom-panel.ts, src/core/ownflow.mjs |
| Watchlist and confluence | `rowConfluence`, `METRICS.conf`; scanner "Conf" column (sortable, filterable, hover members); watchlist "Conf" column; `gammaOf` maps the desk's gamma result like the chart | src/desk/scanner-filter.ts, panels/scanner-panels.ts, panels/misc-panels.ts |
| Harness | New chart-suite check **CH-VOLUME-PANE** (F06.05 row): Volume pane with no-side left out and average 3 — newest 12 visible 5-min values and averages vs buy + sell of independent bars (`expect.mjs timeBars`, no desk code); matrix + docs/ACCEPTANCE.md regenerated | scripts/acceptance/checks/charts.mjs, matrix.mjs, docs/ACCEPTANCE.md |

Replay engine: no file of `REPLAY_ENGINE_SOURCES` changed; `REPLAY_ENGINE_VERSION` stays 15 (lock test passes). Tick history never reaches the market tape or the recorder.

## Tests

- New `tests/desk-chart-studies-final.test.mjs` (14 tests, hand values from the definitions): run against main's code (with only the two new modules copied in) **12 fail**, the 2 that pass test only the new pure modules; all 14 pass on the branch.
- `tests/desk-own-studies-step11b.test.mjs`: version assertion 2 → 3.
- `npm run -s typecheck` clean; `npm run -s build` OK; full `npm test`: **1261 pass, 12 fail** — exactly the 12 known guarded-environment failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3); 680 s.

## Container results (harness checks, never acceptance)

Hub from this branch on a scratch runtime (`TRADEDESK_DESK_RUNTIME`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790), synthetic fixture `make-fixture.mjs` (12 instruments, 909,385 lines, 2026-10-12 08:20–09:30 CT), headless Chromium from `/opt/pw-browsers`:

- `run.mjs --suite charts --charts series,volumePane --at "2026-10-12 09:25:00" --source sim`: **51 PASS** (48 base + CH-SERIES, CH-VOLUME-PANE, CHARTS-RESTORE).
- Same with `--perturb` (last ESZ6 print removed from the expected side): **CH-VOLUME-PANE FAIL** as it must (newest bar 513 shown vs 509 expected; average 642.67 vs 641.33).
- Simulator tick history through the hub (`tick-history`, sim ESZ6, 2 sessions): two `trades` requests with start/end; 43,862 prints in the newer window, 0 in the older (the simulator only holds a few hours), 165 ms; a replay id refused with the stated reason.

## Open items / for the PM

- **F06.04 live depth (C):** how many earlier sessions Rithmic's `replayTrades` serves, and the time per session (≈ 0.4–0.7 M ES prints per session; the 1,000,000-print limit then holds about 1–2 ES sessions — change `TICK_HISTORY_LIMITS` if the desk shows more is fine). The browser request timeout is 1,600 s.
- The DOM settings (VP colour / units, auction prints) are in the DOM catalog dialog; the DOM VP column with *Exclude* builds its own session rows from the tape (the store's session profile is used for *Include*, unchanged).
- Volume pane units read "contracts" for futures, "shares" for US stocks (Schwab `US` exchange).
- No desk defects found in scope; nothing outside the batch changed.
- Matrix: CH-VOLUME-PANE added to F06.05 (inventory rows have no matrix rows yet — batch B2).

## Desk commands for the PM (after merge, desk restarted with the new build)

```
npm run -s build
TradeDesk.cmd restart
node scripts/acceptance/run.mjs --channel chrome --suite charts                       # all chart checks incl. CH-VOLUME-PANE (rec 2026-10-12 11:58)
node scripts/acceptance/run.mjs --channel chrome --suite charts --charts volumePane --perturb --label container   # self-test only (must FAIL; never a desk result)
```

Manual desk steps (one each):
1. **F08.09 C7:** on a replay with a > 5 s recording hole inside one session — 2026-10-22 07:35–09:01 CT (the desk restart gap; any hole whose two ends fall in the same trading session qualifies): ES 1-min chart with Auction Gap Tracker, Confluence Identifier, Volume Swing — the bar after the hole: Auction Gap label "recording gap: fill unknown" if unfilled; Confluence has no VWAP / dev-POC member after it; a Volume Swing leg spanning it shows "recording gap: V and Δ unknown".
2. **Volume:** Chart menu → Lower panes → Volume pane settings…: each colour mode; No-side "Leave out"; Average 20 — the line follows the bars. DOM settings: VP colour split, units %, values sum to ~100 %.
3. **Overlay Symbol:** ES 1-min chart, 3 history days, overlay NQZ6 (ratio): the overlay line covers the earlier days' bars (not only from the session open); readout anchor time = the first loaded bar.
4. **F06.04 (live Rithmic):** ES chart → History → "Tick data with 1 earlier session…", then 2, 3: note per session the prints, the time to arrive and the oldest session served; the chart's marker line lists each session ("N prints from the provider" or the reason).
5. **F18.02:** ES chart at the 17:00 CT open with Settings → Auction prints Exclude and a session VWAP: VWAP of the first bar changes by the opening auction prints only; DOM settings → Auction prints Exclude: VP / No side at the open price drop by the auction prints, the footer says how many.
6. **Watchlist and confluence:** watchlist and scanner show "Conf" per row; hover lists members; with gamma levels on (NQ/ES via Schwab) a wall can be a member; scanner Filters → "Confluence distance (ticks)" ≤ 8 keeps only near rows.
