# Backtest simulated costs (step 7a, F15.05 / E13) — handoff (October 21, 2026)

Branch `feat/backtest-costs-step7a`, from main c2279fa. Wave 1. For Claude's review and merge; this session does not merge or push `main`. Offline only: no desk, no recordings, no data spending.

## Visible outcome

Pattern Builder has a **Simulated costs** row, saved with the rule: Qty (contracts/shares), Fee/side, Slippage (ticks per fill), fill on touch / on trade-through, Delay (bars). Each Run shows the **no-cost** result (unchanged) and, beside it, the **costed** result for All / In-sample / Out-of-sample, the cost settings used, filled/partial/not-filled/unknown counts, costed columns in the hit table and comparison table, and a thin costed line on the equity chart. Every result is labelled hypothetical. JSON/CSV exports carry the costed results in a defined format for the journal import (step 9b).

Rules were written first in [docs/BACKTEST.md](../BACKTEST.md) (order model, fills, partial fills, delay, session edge, slippage, fees, ticks → currency, export format, limits) — a new doc, so it does not collide with `docs/STUDIES.md` edits in other lanes.

## Changes

| File | Change |
|---|---|
| `src/core/pattern.mjs` | `COSTS_VERSION`, `DEFAULT_COSTS`, `COST_LIMITS`, `checkCosts`, `normalizeCosts`; `validateRule` checks an optional `rule.costs`. Not a replay-engine source. |
| `src/desk/backtest.ts` | `simulateCosts` (the order model), `tickValueOf`, `describeCosts`; `runRule` adds `costed` when `opts.costs` is given (absent → output unchanged); `ruleReport` adds `format`/`formatVersion`/`hypothetical`/`label` always, and `settings.costs`, `instrument.tickValue`, `costed`, per-hit `costed` and appended CSV columns with costs; `comparisonCsv` appends costed columns with costs; `captureRun` copies the costs; `snapshotRecord` carries `costs`/`costedResults`. |
| `src/desk/panels/backtest-panel.ts` | Cost inputs (validated; reason shown; Run refused while invalid), saved with the rule, part of "edited, not saved" and "settings changed since this run"; costed tables, counts, flags, hit/comparison columns, equity line; hypothetical labels; hint text. |
| `server/desk/patterns.mjs` | **Outside the listed lane (needed for "settings saved with the rule"):** the save kept only version/name/trigger/expr; it now keeps validated `costs` (stored with defaults filled in), and revision history keeps them. 3 lines. Not in `REPLAY_ENGINE_SOURCES`; `service.mjs` untouched. |
| `docs/BACKTEST.md` | New: rules, hand-worked examples, export format, limits. |
| `tests/desk-backtest-costs.test.mjs` | New, 16 tests (existing tests unchanged). |

Not touched: `chart.ts`, `chart-panel.ts`, `service.mjs`, `market.mjs`, any replay-engine source, `PROJECT.md`. No engine bump.

## Checks actually run (Linux cloud container)

- `npm run typecheck` — clean. `npm run build` — clean (existing chunk-size warning only).
- `npm test` — 677 tests, 665 pass, 12 fail: exactly the known guarded-environment set (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). (Before building, `workspace-launch` also failed for want of `dist/`; it passes after the build, as on main.)
- `tests/desk-replay-causal.test.mjs` with all pattern suites and the new file: 48/48 pass.
- New tests, values worked by hand from the doc (not from the code), through the real path tape → `BarBuilder` → `runRule`: touch/partial fills against traded volume (2 + 3 of 5), trade-through, delay 1/2/3 bars (3 = past the exit), partial 3 of 5, short with slippage (−6 vs −4), no volume at the price, gap through (filled at the price, not the gap), gap away, unknown-side volume, a cancelled trade at the price, an unapplied correction (flagged), missing footprint (unknown, not guessed), session edge (cancelled / partial), ticks → currency for ES, NQ, CL, 6E, ZN and a stock, unknown point value, no future data (later bars, forming bar, horizon 2), runs without costs unchanged, export JSON/CSV, frozen-run copies, comparison CSV, validation and saving with the rule (new revision, history, reload), and the real panel under the fake DOM (labels, settings line, counts, both tables, stale flag, save payload, invalid input).
- Reverted-logic checks: each of six single mutations of `simulateCosts` (no volume limit, no session check, a bar past the exit, delay off by one, unknown footprint ignored, unknown-side volume dropped) makes 1–10 of the new tests fail.

## Limits

- Bars only: trade order inside a bar is unknown, so a fill and the exit in the exit bar are both assumed possible. Touch fills assume all volume at the price reached the order (no queue position): an upper bound, flagged.
- Delay is in bars, not seconds. Exit is always at the exit bar's close (market); no stop/target orders. No fee schedules, minimums, impact or currency conversion.
- The journal store (`server/desk/journal-store.mjs`, step 9b's lane) still keeps only the no-cost parts of "Send to journal"; the export file holds everything for F16.04's import.
- Cost edits after out-of-sample results were seen count as rule edits (hindsight flag) — conservative.
- Offline evidence only; Windows/browser/desk acceptance not done.

## Desk checklist (2026-10-12 replay, ≤10 items)

1. Open Pattern Builder on a 2026-10-12 replay instrument (e.g. ES, 1m); the Simulated costs row shows Qty 1, Fee 0, Slippage 0, fill on touch, Delay 0 for an older saved rule, and the rule is not marked "edited".
2. Run a rule with hits: the no-cost tables match the previous build's numbers; a "Costed (simulated orders)" section and the hypothetical label appear.
3. Set Qty 5, Fee 2.50, Slippage 1, Run: "Cost settings used" names exactly these, with tick value 12.5 USD; in the hit table each filled hit's costed ticks = its ticks − 2.4 (2 slippage + 5.00 fees ÷ 12.50).
4. Switch to fill on trade-through and Run: costed hits filled drop or stay equal; never rise.
5. Set Delay larger than "Exit after": every hit is "unfilled (delay-past-exit)".
6. Change any cost setting: the yellow "settings changed since this run" note appears; Save makes a new revision; reload the desk — the settings come back with the rule.
7. Export report (JSON): `format` `tradedesk.backtest-result`, `hypothetical: true`, `settings.costs`, `costed`, per-hit `costed`; Export hits (CSV) ends with the costed columns and `hypothetical` = yes.
8. Compare values of one setting: the table and its CSV show costed columns.
9. Seek the replay back before the run position: results, markers and costed parts are cleared (existing rule), with no error.
10. Run on NQ or CL: values use 5.00 / 10.00 per tick.
