# Handoff — `feat/residuals-pattern2` (Pattern Builder / alerts / backtest residuals), October 22, 2026

Base: `main` at 6a1e265. Claude Code cloud session (scheduled run); offline only — no provider call, no credential, login or account action, no data spending, no order of any kind. Rules written first: [DEFINITIONS R1–R9](../DEFINITIONS.md#residuals-pattern2) (TradeDesk's own definitions, delegated October 21; each with a validation example the tests use). Rows: F15.03, F15.04, F15.05, E12, E13, F08.08, F09.06, F16.04 and the 11a studies E08, E10, E15, E16, E19, E20, Sprint, Speed of Tape, Stop Spotter as inputs. Nothing here is desk, recorded-session or live acceptance.

## Visible outcome

- **Pattern Builder / server rules read the ten 11a flow studies** (TD Pace & Pressure, Sprint, Speed of Tape and Instant, Stop Spotter, TD Cumulative Iceberg / Stop, TD Wall, TD Reload, TD Liquidity Scan, TD Liquidity Tracker) as study parts, from the same trackers as the chart, mapped onto the bars by each bar's **end** — so a value at bar *k* never includes the forming bar or an empty period after the bar (the chart, which maps by the next bar's start, would). Data basis is stated in a Run's flags; missing data gives the chart study's reason; the three "newest only" outputs are refused with the reason.
- **TD Regime (E20) as a rule input** (`regime` part: class indicators, d / u / v; provisional = the forming minute) through a per-bar causal replay of the tracker (columns before each bar's end only).
- **Initial Balance levels** (`ib` part: high, low, range, mid, extensions; developing values only with "use provisional values") in rules, pattern alerts and as a study alert from the chart's IB study.
- **Chart → *Alert on a study…*** now accepts the IB study, a study whose input is another study on the chart (up to three deep), and every 11a flow study (newest-only outputs left out; refused with the reason on a market without the data). TD Regime has no chart-study entry: it is reached through a Pattern Builder rule and *Alert on this market*.
- **Alerts on Renko, vol and point-and-figure bars** (server builders equal to the chart's) from the chart dialog, the Pattern Builder and the **"+ New alert"** dialog, which now takes the bars as the chart writes them (`5m`, `500T`, `4Rk`, `10/3VB`, `4x3PF`, `4x3PFc1m` …).
- **MBO availability split by time** within a run (from each heat column's recorded book source); **signal inputs on a forming count bar** (intrabar alerts) now read signals known by the data time.
- **Backtest**: optional *fills from recorded prints* (bar fills where the run holds no prints, labelled per hit), a **delay in seconds** (prints and bars), and the **exit on the triggering print** (the first print at or after the exit bar's end + delay). Defaults keep the earlier bar rules: earlier saved rules and results are unchanged.
- **Journal**: the panel's *Export hits (CSV)* now imports as a hypothetical book (same book as the JSON); older CSVs are refused with the reason.

## Changes

| File | Change |
|---|---|
| `docs/DEFINITIONS.md` | New additive section R1–R9 (definitions + validation examples). |
| `src/core/flow-inputs.mjs` (new) | Flow-study rule series (`flowSeries`, bar-end mapping, coverage, causal Stop Spotter percentile, E19 booking), refusals, data-basis notes; `RegimeReplay` + `regimeValue`; `serverFlowMarket` (adapter over the server Market). |
| `src/core/ib-rule.mjs` (new) | Initial Balance per bar at its end (`ibStates`, `ibValue`, the study's window and rounding), settings check. |
| `src/core/synthbars.mjs` (new) | Server Renko / vol / point-and-figure builders (`SynthBarBuilder`), alert bar specs (read, text, from / to a chart spec). |
| `src/core/backtest-csv.mjs` (new) | Hits CSV → report object (`hitsCsvReport`, RFC 4180 parser). |
| `src/core/pattern.mjs` | Flow studies in `STUDIES`; `regime` and `ib` parts (validate, evaluate, units, words, parameters); MBO coverage by time (`mboByTime`); optional costs `fills` / `delaySeconds` (`OPTIONAL_COSTS`; `DEFAULT_COSTS` unchanged). Rule format 1, costs 1 (additive). |
| `src/core/rule-inputs.mjs` | `mboCoverage`; `mboSeries` takes per-bar coverage. |
| `src/desk/backtest.ts` | Prints fills / delay seconds / triggering-print exit (`simulatePrints`, `printsCover`), per-hit `basis` / `exitBasis` / `fillTimes`; captureRun freezes the flow market, heat for MBO / regime and the tape for prints fills; `freezeTape` keeps late-source and original rows; journal-import CSV columns (opt-in, set by the panel's export). |
| `src/desk/panels/backtest-panel.ts` | Cost controls (bar fills / fills from recorded prints, + seconds); *Alert on this market* takes Renko / vol / P&F; MBO availability from the heat columns; run context hands the store and `mboByTime`. |
| `server/desk/alerts.mjs` | Synthetic alert bars; forming-bar end = data time + 1 µs; flow market adapter, per-alert regime replay, `mboByTime`; `ib:levels` study alerts; study alert `input` (study of a study, ≤ 3 deep). |
| Outside the stated lane (needed; small) | `src/desk/alert-rules.ts`: `chartStudyAlert` (IB, study of a study, flow studies) and `alertValueIsPrice` — additive, `studyAlertStudy` unchanged. `src/desk/panels/chart-panel.ts` (study-alert dialog only, not `chart.ts`): six lines and two imports — the candidate list calls `chartStudyAlert`, the chart's bars via `alertBarsOfSpec` and their text (3 lines), `input` in the saved params, the unit check via `alertValueIsPrice`. `src/desk/panels/alerts-panel.ts`: the "+ New alert" pattern dialog's bars text field. `src/core/hypothetical.mjs`: one hook so the journal reader (browser preview and server import) accepts the hits CSV. `docs/STUDIES.md`, `docs/PATTERN.md`, `docs/BACKTEST.md`: short additive notes. |
| Tests | New `tests/desk-residuals-pattern2.test.mjs` (14 tests). Extended `tests/desk-replay-causal.test.mjs` (11 residuals inputs in the replay-at-C = recording-cut-at-C comparison, with a has-data check). |

Not touched: any `REPLAY_ENGINE_SOURCES` file, `service.mjs` (no wiring line needed: the alert engine builds its flow adapter and regime replays itself), `src/desk/chart/chart.ts`, `dom-panel.ts`, `tape-panel.ts`, `schwab.mjs`, `gex.mjs`, `src/desk/journal.ts` (the reader hook made a change there unnecessary), PROJECT.md. No replay engine version change.

## Definitions written (DEFINITIONS.md#residuals-pattern2)

R1 flow studies as inputs (bar-end mapping, coverage 0 vs unknown, refused outputs, Stop Spotter booking and its percentile from sweeps known by the bar's end) · R2 TD Regime per-bar replay · R3 IB levels (confirmed / developing / incomplete; rounding) · R4 study alert on another study · R5 Renko / vol / P&F alerts and typed bars · R6 MBO availability by time · R7 forming-bar end for intrabar signal inputs · R8 prints fills, delay in seconds, triggering-print exit, fallbacks · R9 hits CSV import columns.

## Checks actually run (cloud container, Linux, Node 22)

- `npm run typecheck` — clean. `npm run build` — succeeds (existing chunk-size warning only).
- `npm test` (after the build) — 996 tests, 984 pass, 12 fail: exactly the known guarded-environment set (S02 ×2, S03 ×2, H08 ×2, A05 ×3, M06, M07 ×2). `desk-replay-causal` and the replay engine lock pass. (Main at 6a1e265 before this batch, same container: 982 tests, the 12 known failures plus `options on the future (simulator)` — an `options-chains` folder existed after the run; it passed in this branch's run, so it looks timing-dependent and is not this batch's.)
- `tests/desk-residuals-pattern2.test.mjs` — 14 pass, through the real paths (`inputSeries` / `evaluateRule`, `runRule` / `freezeRun` / `snapshotReport`, the `AlertEngine` on a real server `Market`, `readBacktestExport`, the chart's `BarBuilder` and `computeIb`). Hand values from the definitions: bar-end mapping [1, 3] vs the chart's [2, 3]; Speed of Tape 0.1 / 0.05 prints/s and 21/60 contracts/s; a Stop Spotter run known at 01:05 booked in the 120 s bar (0, 20), in the 60 s bar when one exists (0, 20, 0), not qualified when the earlier sweep is known only later; TD Wall active 1, 1, 0 (confirmed 00:30, pulled 01:10); refused outputs; Level 1 / no depth / no market reasons; a server Speed-of-Tape study alert firing on the busy bar; TD Regime Normal from bar 12, Stressed from bar 14, d 0.45 at bar 13, provisional, range-only without heat, cut-vs-full equality; IB developing / completed (104 / 98, range 6, mid 101, extensions 110 / 92; 0.5 × 7 → 108 / 93) equal to `computeIb` at every bar end, a cross rule and the `ib:levels` study alert; SMA(2) of SMA(2) = 12, 14.5, fires on the 4th bar (rule and server end to end), the chart resolving the input study; Renko example bricks; Renko / vol / P&F (both methods) on a 4,000-print seeded tape with cancels and corrections equal to the chart's builder fed in pieces; text round trips; a Renko pattern alert firing at the next brick; MBO by time [unknown, unknown, 3], cumulative unknown, E19 the same, the market-state fallback; an intrabar 5T alert firing on an iceberg known before the data time; prints fills 1 @02:02, 1 @02:04, 3 @03:01, exit 105 → 167.50 USD / 2.68 net ticks, MFE 4 / MAE 2, trade-through 5 @03:02, delay 2 s → bar-close exit labelled, bars with 90 s delay, history fallback, cut-tape equality, export fields; hits CSV ≡ JSON book, refusals (older CSV, mixed rows), no-cost CSV.
- No future data: 19 new inputs (all ten flow studies incl. book studies, regime incl. provisional, IB, MBO by time) at six bar positions equal a run on bars ≤ k with the market cut at bar k's end (plus the print that completes the bar, which only advances the data clock); `tests/desk-replay-causal.test.mjs` passes with the residuals inputs in its comparison.
- Reverted-change / mutation checks: with the batch reverted the new test file cannot load (its modules do not exist) and the `desk-replay-causal` extension fails (unknown studies / parts). Six single mutations, each restored after: mapping by the next bar's start (R1 and no-future tests fail), regime columns at or before the bar end (R2 and no-future fail), the chart's Stop Spotter percentile (R1 Stop Spotter test fails), no triggering-print exit (R8 fails), the forming bar's end unknown (R7 fails), no MBO split by time (R6 fails).
- Not run: any browser (container or Windows), the desk, a real recording outside the test fixtures, live data.

## Items

| Item | State | Note |
|---|---|---|
| 11a flow studies as Pattern Builder inputs (F15.03, E12) | done | R1; data basis and coverage per study; newest-only outputs refused. |
| 11a flow studies as server alert inputs; "Alert on a study…" accepts or refuses each (F08.08, E08, E10, E15, E16, E19, E20, Sprint, Speed of Tape, Stop Spotter) | done | Accepted with their outputs; refused on markets without the data, and for the three newest-only outputs. TD Regime: via rules only (no chart study). |
| TD Regime (E20) as a rule input, per-bar causal replay | done | R2. |
| IB levels as rule and alert inputs (F09.06) | done | R3; "other IB extension references" stay undefined (not in scope). |
| Study alerts on another chart study (F08.08) | done | R4; up to three deep. |
| Renko, vol, P&F alerts; count bars from "+ New alert" (F15.04) | done | R5. |
| MBO availability split by time within a run | done | R6; desk-engine heat columns; elsewhere the market state as before. |
| Signal inputs on a forming count bar | done | R7. |
| Backtest fills from recorded trades, labelled fallback (F15.05, E13) | done | R8; opt-in setting (default bar fills keeps earlier results). |
| Delay in seconds; exit on the triggering print | done | R8. |
| Hits CSV importable into the journal (F16.04) | done | R9; the panel's export only (ruleReport's plain CSV unchanged). |
| "Send to journal" keeps no-cost parts only (F15.05 remainder) | left | `server/desk/journal-store.mjs` is the journal lane; not in this batch's list. |
| Chart study inputs from MBO-derived series | left | `chart.ts` lane (unchanged limit). |

## Limits

- **Book studies in backtests** see only the heat columns the browser holds: about 30 minutes of 250 ms columns (Wall, Reload, Scan, Tracker by default); earlier bars are unknown (stated in the flags). The Tracker with `columns: '2s'` covers the session. On the server the same 30 minutes apply.
- **TD Regime** in rules is read one bar late relative to the chart strip for minute-aligned bars (the minute completes only with the next column); on recordings with a frequently stale book it is mostly warming / no data (as on the chart).
- **IB:** the extension uses the first of the chart study's multiples; the study's "developing" until a print after the window end becomes "confirmed" at the bar end in rules (stated in R3).
- **Prints fills:** queue position not modelled (touch is an upper bound); the exit fills at the triggering print's price whatever its size; a run's prints are what the store holds (no history prints).
- **MBO by time** relies on the heat columns recording the book source (desk engine v11+); the fixture-based checks used synthetic columns.
- Flow-study cost not measured in a browser or over a full session; trackers are rebuilt per Run (frozen market) and incremental per server market.
- Offline only; `inputSeries` and the dialogs were not rendered in a browser.

## Desk checklist (Claude; 2026-10-12 replay unless stated; ≤ 10 items)

1. Pattern Builder on the ESZ6 replay, 1m: *Study → TD Pace & Pressure → Rate* > 0 AND *Speed of Tape* > 1; Run — hits only on bars with tape; flags state the data basis; no page errors.
2. Same: *Study → TD Wall → Bid wall threshold* is refused with "newest value only".
3. Rule with *TD Regime → Regime is Normal* = 1: Run — values only after the first confirmed regime; compare one hit with the chart's regime strip one minute earlier.
4. Rule *Close crosses above IB high (RTH 60)*: hits only after 09:30 CT; with "use provisional values" on IB high, hits inside the window appear.
5. Chart with RSI and an SMA whose input is the RSI: *Alert on a study…* lists the SMA; save "value crosses above 50" on 1m — the Alerts panel describes "… of RSI".
6. Chart *Alert on a study…* on TD Speed of Tape and on the IB study: both save; on a Schwab stock chart the TD Pace alert is refused with "needs tape with aggressor sides".
7. "+ New alert → Pattern rule" with bars `4Rk` on a live / simulated ES: saved; the list shows "on 4Rk bars"; it fires when a brick completes.
8. Pattern Builder costs: *fills from recorded prints*, + 1 s: Run — the costed hits show basis "prints" and exit "triggering print"; with *bar fills* the results equal the earlier ones.
9. Export hits (CSV) from that run and import it in the Journal: preview shows the rule, symbol and hits; imported as a hypothetical book.
10. Seek the replay backwards after a Run: results clear as before.
