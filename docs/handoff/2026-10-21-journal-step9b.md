# Journal step 9b — hypothetical scenarios and backtest imports (`feat/journal-step9b`, wave 2)

Row: PROJECT F16.04 (MISSING → built, offline-verified only; Claude sets the row state at merge). Base: `main` at 609d480
(includes journal 9a and backtest costs 7a). Rules written first: [JOURNAL.md#hypothetical](../JOURNAL.md#hypothetical),
worked examples E–G.

## Visible outcome

- Journal toolbar **Hypothetical ▾**: *Scenario from the copied reward/risk drawing* (chart → Drawings → Copy selected
  drawing), *New reward/risk scenario*, *Import a backtest report (Pattern Builder JSON)*.
- Scenario dialog: entry/stop/target/quantity/fee/multiplier/currency/tick size; every edit recomputes risk, reward,
  ticks, R:R, net R:R, break-even win rate (or "never breaks even"); save/open/delete (DELETE confirmation).
- Each trade row has **What-if**: quantity, stop, target; the real trade is shown unchanged beside the hypothetical one.
  Stop/target are decided by the prints of an open Rithmic/Schwab market or a replay of a real recording covering the
  trade, else by a user-entered lowest/highest price (both reached → a range, order unknown), else "unknown".
- A **Hypothetical** section (labelled on every table) lists scenarios, backtest books (version, hits, no-cost value,
  costed filled/partial/not-filled/unknown) and **Hypothetical vs real** by rule, day or instrument, per currency, with
  a CSV export. Real trades join a rule by a tag equal to its name or `rule:<name>`.

## Changes

- `src/core/hypothetical.mjs` (new, pure): scenario arithmetic and the Pattern Builder report reader, shared by panel
  and store so preview and server checks follow one rule. A new file outside the listed lane (no other branch touches it).
- `src/desk/journal.ts`: `scenario`, `drawingScenarios` (uses the chart's own `parseAnnotations`, read-only),
  `pathFromTape`, `whatIfTrade`, `bookSummary`, `compareHypothetical`, `comparisonCsv`; round trips gain `traded` and
  `pointValue` (additive); the JSON export gains a separate `hypothetical` block.
- `server/desk/journal-store.mjs`: `importBacktest` (format/version gate, content-SHA-256 duplicate refusal, ≤ 100 books),
  `saveScenario`/`cleanScenario`, delete scopes `backtest`/`scenario`, analysis records keep `hypothetical`, `costs`,
  `costedResults`. New requests ride the existing `journal-analysis-save` op (`backtest` / `scenario` fields) because
  `service.mjs` routes a fixed op list — service.mjs is unchanged.
- `src/desk/panels/journal-panel.ts`: menu, dialogs and section above.
- `tests/desk-journal-step9b.test.mjs` (new, 9 tests); `tests/helpers/fake-dom.mjs`: comma selector lists (extension,
  needed for `dialog()`'s focus selector).
- Not touched: chart.ts, chart-panel.ts, dom-panel.ts, store.ts, market.mjs, service.mjs, replay-engine sources, backtest.ts.

## Checks actually run (Linux cloud session, Node 22.22.0)

- `npm run typecheck`: 0 errors. `npm run build`: 0.
- `node --test tests/desk-journal-step9b.test.mjs`: 9/9 — examples E, F, G with hand-derived values; real annotation
  exporter → scenario; the real `ruleReport` exporter (partial fill) read back exactly; edges: pre-7a report (version 0),
  `formatVersion` 2 / non-integer / `hypothetical: false` / other format / hits CSV / bad JSON refused, unreadable hits
  listed, no-currency book withheld, EUR vs USD rows separate, overlapping books counted once, unknown-multiplier real
  trades withheld; store: fills/round trips/day results byte-identical after import, same file and re-export refused
  with the journal file unchanged, confirmed deletion, scenario validation, routes through `DeskService`; the real panel
  under the fake DOM (comparison rows, real stats unchanged, what-if dialog).
- Mutation checks (each reverted after): removing overlap de-duplication, commission scaling, content-hash duplicate
  check, version gate, real-currency guard, or charging the fee once instead of per side → 1–3 tests fail each.
- Full `npm test`: 738 tests, 726 pass, 12 fail — only the known guarded-environment ones (S02, S03, H08, M06, M07, A05).
  (Before `npm run build` the 3 workspace-launch tests also fail for want of `dist/`; they pass after the build.)

## Limits

- Offline only: no browser, Windows desk or recorded-replay check of the panel; no real Pattern Builder file from the
  desk was imported (fixtures and the real exporter function only).
- What-if stops/targets fill exactly at the price (no slippage, no queue); prints come only from a market or replay
  already open in the desk (no history request is made); the entered range cannot order stop vs target.
- Backtest hits count on their signal day (the export has no exit time); the hits CSV is not importable (JSON only).
- Real trades are linked to rules by tags only; one trade tagged with two rules counts in both rule rows.
- The scenario's copied drawing gives no multiplier: it comes from the journal instrument table / product table.

## Desk checklist (Claude, 2026-10-12 replay; ≤ 10)

1. Chart ESZ6 replay: draw a reward/risk (entry → stop → target), Copy selected drawing; Journal → Hypothetical ▾ →
   Scenario from the copied drawing: prices match the drawing's label; R:R equals the chart's.
2. Change quantity and fee in the scenario: values follow example E arithmetic; Save, reopen, delete with DELETE.
3. Import a small fills CSV for 2026-10-12 ESZ6 (times inside the open replay); What-if on a trade with the replay open:
   "Using prints of replay-…" shown; a stop inside the trade's range exits at the first print through it.
4. Same What-if with the replay closed: entered lowest/highest path; both reached → range shown, not one number.
5. Pattern Builder on the replay: run a rule with costs, Export report (JSON), import it in the Journal: hits and
   filled/partial counts equal the Pattern Builder's costed counts.
6. Import the same report again, and a re-export of it: both refused, journal unchanged.
7. Tag a real trade with the rule name: it appears in that rule's row; by day / by instrument switch works; CSV export
   rows all end with `yes`.
8. Journal statistics, day results, exposure and trades CSV are identical before and after the import.
9. Export everything (JSON): scenarios and books appear only under `hypothetical`.
10. Delete the book (DELETE) and "Delete everything": hypothetical section gone.
