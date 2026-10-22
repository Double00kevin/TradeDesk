# `feat/residuals-tape-dom2` — remaining tape / DOM-panel code items (October 22, 2026)

Branch from main 6a1e265, October 22, 2026 (cloud session, offline only: no provider call, login, account action, order or data spending; synthetic fixtures and the minimal DOM). **No replay-engine source changed** (REPLAY_ENGINE_SOURCES untouched; engine stays v11). Offline-verified only: no browser, desk, recording or live acceptance is claimed.

## Visible outcome

- Time & Sales, Big Trades (DOM column), the chart's big-trade bubbles and the speed "orders" unit group prints by the **aggressor order id** where the print has one, falling back to exchange time + side; the tape header and DOM footer say which rule was used; the tape's detail line shows each order's structure (single / block / sweep, levels, passive orders filled).
- DOM: new columns **POC** (POC Dynamic), **S.Imb** (Session Imbalance), **V.Swing** (Volume Swing); new strip **Cumulative Iceberg / Stop** (E19); CVD strip **size filter** (per print or per order, min / max); Book Speed label with **coverage**; Spread strip **EMA / SMA smoothing**; treasury change columns and context line in **32nds**; the minimum-order filter re-reads a changed level at once instead of once a second.
- MBO panel: Stop Spotter uses **swing-point pools** from a linked chart's bars of the same market.
- Keyboard shortcuts in DOM, Time & Sales, MBO, gamma and journal panels; **?** shows the list (customisable per panel). [SHORTCUTS](../SHORTCUTS.md).

## Definitions written first (additive, [DEFINITIONS § tape and DOM residuals](../DEFINITIONS.md#tape-dom-residuals))

R1 order grouping with ids · R2 TD execution structure · R3–R5 DOM POC Dynamic / Session Imbalance / Volume Swing (DOM adaptations stated) · R6 DOM E19 strip · R7 CVD size filter · R8 Book Speed coverage · R9 Spread smoothing · R10 treasury 32nds · R11 incremental order filter · R12 MBO swing pools · R13 panel shortcuts. Each has a hand-worked validation example; the tests use those examples.

## Items

| Item | State | Notes |
|---|---|---|
| Order grouping by aggressor/passive ids, time + side fallback, labelled (F10.01, F10.05, Big Trades, bubbles) | **Done** | `tapeflow.orderKey` (`TAPEFLOW_VERSION 2`): `groupPrints`, `tapeRows`, `SpeedIndex`, `bigTradeBubbles` (`status.groupedBy`, provisional by the newest print), DOM `bigTradeRows` / `BigTradesSince` (now on `groupPrints`; footer "big trades grouped by …"). An id-less print never joins an id order; prints past the 50,000 kept fall back. The chart's bubble *hover* text does not show the rule (chart.ts lane); the data carries `grouping`. |
| F10.05 classifications | **Done (TD structural classes)** | `orderStructure` / `structureText`: single / block / sweep, levels, passive orders, largest passive fill; Time & Sales detail line. F10.04's four order-linked classes stay in the licensed appendix (not claimed). |
| DOM POC Dynamic | **Done** | Column `POC`: developing POC/VAH/VAL (session or RTH, VA %), p1–p3 previous POCs from the per-minute path; footer "POC … (moved n×)". `PocDynamic` incremental = fresh (tested). |
| DOM Session Imbalance | **Done** | Column `S.Imb`: B / S, stacked rows shaded, ratio and no-side contracts in the footer (tdsessimb parameters). |
| DOM Volume Swing | **Done** | Column `V.Swing`: last four legs `H`/`L` + volume at the ending swing, developing `h`/`l …`; own 60 s bars, reversal 20 ticks (settings). |
| DOM Cumulative Iceberg / Stop (E19) | **Done (strip)** | `iceStopBuckets` on the E19 ledger: O(points + signals); iceberg unavailable without MBO; increments after the data clock left out. No per-price column. |
| DOM CVD size filters and controls | **Done** | Unit print / aggressive order, min, max (Catalog settings); label names the filter; `CvdFlow` incremental = fresh (tested). |
| Book Speed coverage display | **Done** | Label "coverage n% of W s, g gaps · from hh:mm:ssZ"; inspection `strips.bookSpeed.coverage`. |
| DOM Spread strip smoothing settings | **Done** | None / EMA / SMA, length in 250 ms columns, restart after gaps (`regime.smoothSeries`, the chart pane's rule). |
| Treasury change in 32nds (F11.05) | **Done** | `changeFrom(…, display)`: price units via `formatTick` for `display: 'treasury'` (columns and context line). `DOM_VERSION` 1 → 2. |
| DOM order filter without the 1 s / 80-level re-read lag (F11.02) | **Done (browser side)** | `OrderFilterCache`: a level is re-read on the frame its MBO size/count changes; all visible levels every 5 s; a stale read shows the unfiltered MBO total (dim), never the old filtered value. Still one `level` request per changed level (no per-order MBO feed to the browser — server lane). |
| Stop Spotter in the MBO panel with Swing Point pools | **Done** | `linkedChartSpec`: the first chart in the panel's link group showing the same market; its bar type rebuilt in the panel from the loaded tape. None → stated "Swing-point pools off". |
| Keyboard shortcuts for DOM, tape, MBO, gamma, journal + list (F19.04) | **Done** | `src/desk/shortcuts.ts`; per-panel sets saved in the shortcut library (`panels`); conflicts / reserved keys refused; `?` list + Change keys…; [SHORTCUTS](../SHORTCUTS.md). gamma-panel.ts and journal-panel.ts got a 4–6 line wiring each (needed for the item). |

## Changes

| File | Change |
|---|---|
| `src/core/tapeflow.mjs` | `aggressorId`, `passiveId`, `orderKey`, `keyBasis`; grouping in `groupPrints` / `tapeRows` / `SpeedIndex` by id then time + side; `grouping` on groups and rows; `groupedBy` in bubble status; provisional by the newest print; `orderStructure`, `structureText`. `TAPEFLOW_VERSION 2`. |
| `src/core/domstudies.mjs` (new, not an engine source) | `PocDynamic` + `pocMarks`, `sessionImbalanceRows`, `volumeSwingMarks`, `iceStopBuckets`, `CvdFlow` + `cvdFilterText`, `bookSpeedCoverage`, `spreadSmoothed`, `OrderFilterCache`. `DOM_STUDIES_VERSION 1`. |
| `src/desk/dom.ts` | Big Trades on tapeflow grouping (+ `Grouping`, `groupingText`); `changeFrom` treasury 32nds; `DOM_VERSION 2`. |
| `src/desk/panels/dom-panel.ts` | Columns `dpoc`, `sessImb`, `vswing`; strip `iceStop`; CVD filter, Spread smoothing, Book Speed coverage; variants / strip settings in Catalog; incremental order filter; treasury display; footer grouping / POC / imbalance text; inspection `variants`, `bigGrouping`; shortcuts. |
| `src/desk/panels/tape-panel.ts` | Header counts orders by id / time+side; detail line 3 = grouping + structure (`dataset.detail`); settings hint; shortcuts. |
| `src/desk/panels/mbo-panel.ts` | `linkedChartSpec`; swing bars for Stop Spotter (`dataset.swingPools`); shortcuts. |
| `src/desk/shortcuts.ts` (new) | Panel action lists, defaults, read/assign/save, `attachShortcuts`, `cycleValue`, shortcut list and editor dialogs. |
| `src/desk/panels/gamma-panel.ts`, `journal-panel.ts` | Shortcut wiring only. |
| `docs/DEFINITIONS.md` | Additive section R1–R13 + build-map row. |
| `docs/TAPE.md`, `docs/DOM.md`, `docs/SHORTCUTS.md` (new) | Rules updated in place (ids now in the browser; DOM gap end exact per `fix/server-residuals`). |
| `tests/desk-residuals-tape-dom2.test.mjs` (new) | 15 tests (below). |
| `tests/desk-replay-causal.test.mjs` | Extended: `domOf` adds POC path, Session Imbalance, Volume Swing, E19 strip, filtered order CVD, coverage, EMA spread (compared replay-at-C vs cut-at-C). |
| `tests/helpers/fake-dom.mjs` | Extended: `Element.after()` (the gamma panel uses it). |

## Checks actually run

- `npm run typecheck` — clean. `npm run build` — built (only the existing chunk-size warning).
- `node --test tests/desk-residuals-tape-dom2.test.mjs` — 15 / 15 pass: R1 grouping (store snapshot + tick with ids, without ids, speed, bubbles, provisional), R1 edges (id dropped, cancel, resnapshot, incremental Big Trades = fresh print by print), R2 structure, tape panel header/detail/keys, R3/R4 POC + Session Imbalance (incremental = fresh, path finality at the minute end, panel cells / footer), R5 Volume Swing (E04 example via BarBuilder and panel), R6 E19 strip (example, no future data at 15:01:20, no MBO), R7 CVD filter (print / order / max, incremental = fresh, panel), R8/R9 coverage + smoothing (pure and panel), R10 treasury (pure and ZN panel), R11 incremental order filter (panel: frame-driven re-read of only the changed level, no stale value; cache 5 s rule), R12 MBO swing pools (linked / not linked / unlinked), R13 shortcut sets, DOM keys, MBO / gamma / journal keys.
- **Reverted-change checks** (each change undone in the working copy, the new file run): ids ignored in `orderKey` → 4 tests fail (R1 ×2, R2, tape panel); frame-driven order re-read removed → R11 fails; treasury branch removed → R10 fails.
- Full `npm test` (after `npm run build`): **997 tests, 985 pass, 12 fail — only the 12 known guarded-environment failures** (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). Main 6a1e265 in this container: 982 tests, the same 12 (+ 3 launcher tests that need `dist/`, which pass once built). `tests/desk-replay-causal.test.mjs` passes with the extended `domOf`.

## Limits

- Offline only: no browser, desk, recording or live check. The real Rithmic coverage of aggressor / passive ids on CME prints is as documented, not observed; grouping falls back where they are missing (and for prints older than the 50,000 kept).
- The chart's bubble hover and the bubble settings text do not name the grouping rule (chart.ts lane); `bigTradeBubbles` returns it. Other order groupings are unchanged (time + side): server signals (signals.mjs, engine), `orderflow.aggressiveOrders` as used by bar statistics / Deep Delta "aggregated orders" (barcalc.mjs), the footprint "order" unit and server alerts, and `studies.bigTrades` (kept for its tests) — chart / server lanes; switching them would make them agree with the tape.
- Order filter: the browser has MBO level totals only, so a change that keeps a level's size and order count (two orders resized in opposite directions) shows up at the 5 s re-read; each changed level is still one `level` request (no per-order MBO feed to the browser).
- E19 on the DOM is a strip, not a per-price column; hub signals are still not revised by trade corrections (signals.mjs lane), so the rebooking path is exercised only by tests.
- Volume Swing / POC Dynamic use the DOM's own tape-built bars and session; history bars without per-print data are not in them. Stop Spotter swing pools rebuild the linked chart's bar type from the loaded tape (a chart's back-filled history bars are not reused); the swing pools refresh when the signals list redraws.
- Shortcuts work while the panel has focus; letters ignore Shift (the chart's key names); popped-out panels are created in the main window, so their keys follow the same saved set.

## Desk checklist (2026-10-12 replay, ESZ6, ≤ 10 items)

1. Time & Sales on the replay: the header shows "orders by id …" (or "by time+side (no ids)"); click an order row: line 3 names the rule and the structure.
2. DOM with Big column: footer line 2 ends "big trades grouped by …"; counts look like the tape's grouped rows ≥ the Big size.
3. DOM Columns: show POC, S.Imb, V.Swing — POC row matches the chart's Dynamic POC (session reset ETH) at the same time; S.Imb rows match the chart's Session Imbalance edge marks.
4. Catalog: CVD unit "aggressive order", min 10 — label "orders ≥ 10", line changes; back to prints.
5. Catalog: Spread smoothing EMA 8 — label shows "smoothed …"; Book Speed label shows coverage.
6. Catalog: Cumulative Iceberg / Stop strip on — values match the MBO panel's "This session, cumulative" line.
7. ZNZ6 DOM (live or replay if recorded): Chg cls in price units shows 32nds (e.g. +0'01.5).
8. DOM minimum order size 5 on an MBO market: filtered sizes follow the book without a one-second lag; rows dim briefly while a re-read is pending.
9. MBO panel in the same link group as a 1-minute ESZ6 chart: the Stop Spotter hint says "Swing-point pools from the linked chart's 1m bars".
10. Press ? in DOM, tape, MBO, gamma and journal: the list opens; C / R / ↑ in the DOM, Space in the tape, V in gamma act; change one DOM key and check the conflict refusal.
