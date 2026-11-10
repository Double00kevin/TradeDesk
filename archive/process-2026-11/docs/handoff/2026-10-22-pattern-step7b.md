# Handoff — `feat/pattern-step7b` (Pattern Builder, wave 3), October 22, 2026

Base: `main` at 1a53d2f (steps 3, 5, 6c, 7a, 10b, 11b, 11c merged). Claude Code cloud session; offline only — no provider call, no credential or account action, no data spending, no order of any kind. Rules written first in [docs/PATTERN.md](../PATTERN.md) (TradeDesk's own; no vendor equivalence). Rows: F15.03, F15.04, E12, the step-3 inputs (F09.01–F09.03, F09.07) and F08.02's MBO-derived inputs. Nothing here is desk, recorded-session or live acceptance.

## Visible outcome

- **Pattern Builder editor** — new operand kinds: *Bar statistic* (no-side volume, duration, rates, averages, buy ÷ sell, COT high/low and COT % from the first or last print, session volume/delta), *Footprint* (imbalance rows and stacks with diagonal / same-price comparison and the three zero policies, dominant rows, filtered volume/delta, POC; row size and size filter by print or order), *Order-flow signals / MBO* (iceberg and stop-run contracts booked per bar and per session as they became known, signal counts by kind, evidence class and size), *Liquidity added / removed* (approximate, within N ticks), *Options* (call/put volume and OI, Option Summary, Summary GEX), *Session time* (minutes since the session / RTH open, to the close, bar number in the session). New condition *+ Time window*: RTH, overnight, a HH:MM window (any zone; crosses midnight), a preset segment (Globex Asia/London/US/post, US pre/regular/post…), weekdays, early-close dates, sessions with a holiday halt — on the exchange calendar.
- **Study inputs:** every TradeDesk own-definition study (step 11b) is a study choice. Provisional outputs (Zig Zag extreme, swing provisional high/low, Volume Swing current leg, TD Volume Swing developing leg, TD Session Imbalance, TD Confluence while a member is developing) are read only with **"use provisional values"** ticked; otherwise the rule is refused with the reason (or, for the confluence, unknown on its provisional bars).
- **Unavailable inputs are disabled with the reason** for the linked market (no MBO book, no heat columns, no option series / a replay, no calendar) and the part shows "⚠ unavailable: …"; a Run lists the reason in its flags; values are unknown, never 0.
- **Results:** a **held-out split by sessions** (first ⌊0.7 N⌋ sessions vs the rest) beside the optional date split, with costed held-out statistics; in the JSON export (`results.heldOut`, `costed.heldOut`); fewer than 30 held-out hits is flagged.
- **Alerts:** *Alert on this market* takes tick / volume / range / delta bars (500T, 2000V, 8R, 300Δ) as well as time bars, and an **intrabar** checkbox (first true in the forming bar, once per bar, message starts "PROVISIONAL intrabar"; that bar never fires again). It refuses, with the reason, a rule whose MBO / heat / option input the market cannot supply. Chart → *Alert on a study…* lists own studies and the option panes, offers "use provisional values", the chart's count bars and intrabar. Alerts panel describes count bars and intrabar.

## Changes

| File | Change |
|---|---|
| `docs/PATTERN.md` (new) | The rules (confirmation, every new input, windows, alerts, held-out) with hand-worked examples. |
| `src/core/rule-inputs.mjs` (new) | Provisional table; footprint / statistics / MBO / liquidity / option / window inputs; `optionPaneValues` (moved from `study-defs.ts`, now with bar ends for rules); `LiqSteps` (incremental flow attribution for the server); `SessionClock` (calendar sessions, memoised). |
| `src/core/barcalc.mjs` (new) | `footprintCells`, `barStats` moved unchanged from `src/desk/footprint.ts` / `src/desk/studies.ts` (they now delegate), so rules and server alerts read exactly what the chart shows. |
| `src/core/countbars.mjs` (new) | Tick / volume / range / delta bars for server alerts, the chart's BarBuilder rules (tested equal). |
| `src/core/pattern.mjs` | Own studies in `STUDIES`; `prov`; node kinds `fp`, `stat`, `mbo`, `liq`, `opt`, `time`, `when`; `flow` stacked takes `compare` / `zero`; units, words, parameters, `inputSeries`; evaluation notes for unavailable inputs. Rule format still version 1 (additive). |
| `src/desk/backtest.ts` | Held-out split (`heldOutSplit`, `costedSummary`), report fields, notes as flags; a Run captures MBO state, heat columns, option series, calendar root; frozen tapes gain `lowerBound`. |
| `src/desk/panels/backtest-panel.ts`, `pattern-editor.ts` | Editor parts above, availability, held-out tables, count-bar and intrabar alerts with availability refusal. |
| `server/desk/alerts.mjs` | Count bars (`bars`), `intrabar`, study alerts on own studies / option panes / `prov`, `studyAlertPattern`; rules evaluated with the checked-in calendar (`serverCalendar`, never installed into session.mjs), MBO state, heat columns (`LiqSteps` per alert), option series through a new `optionSeries` hook; unavailable inputs logged once. **Server pattern/study alert sessions are now calendar-aware** (they previously used the weekday table; they now match the browser on holidays). |
| Small edits outside the stated lane (needed for wiring) | `src/desk/footprint.ts`, `src/desk/studies.ts` (delegate to `barcalc.mjs`), `src/desk/chart/study-defs.ts` (`optionPaneValues` delegates), `src/desk/alert-rules.ts` (own studies via `studyDef` — the earlier code crashed on them —, option panes, provisional marker), `src/desk/panels/chart-panel.ts` (study-alert dialog only), `src/desk/panels/alerts-panel.ts` (descriptions; count bars kept on edit). |
| Tests | New `tests/desk-pattern-step7b.test.mjs` (18 tests). Extended `tests/desk-replay-causal.test.mjs` (step-7b inputs in the C5 comparison). |
| Docs | `docs/STUDIES.md` (MBO input row, Pattern Builder inputs, footprint / statistics "not built", study alerts), `docs/BACKTEST.md` (export fields), this report, one STATUS bullet. PROJECT.md not edited. |

Not touched: `server/desk/market.mjs`, `service.mjs`, `signals.mjs`, any `REPLAY_ENGINE_SOURCES` file, `src/desk/chart/chart.ts`, `dom-panel.ts`, `schwab.mjs`, `gex.mjs` (both). No replay engine version change.

**Wiring needed at merge (one line, `service.mjs`, another lane):** pass the gamma series to the alert engine — in the `new AlertEngine(runtime, { … })` options add `optionSeries: id => this.gex.results.get(id)?.series ?? null,`. Until then server option alerts are refused when saved, with that reason (tested both ways).

## Checks actually run (cloud container, Linux, Node 22.22)

- `npm run typecheck` — clean. `npm run build` — succeeds (existing chunk-size warning only).
- `npm test` (after the build) — 929 tests, 917 pass, 12 fail: exactly the known guarded-environment set (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). `desk-replay-causal` and the replay engine lock pass. (Main at 1a53d2f before this batch: 911 tests, the same 12 failures.)
- `tests/desk-pattern-step7b.test.mjs` — 18 pass. Hand-worked through the real paths (`evaluateRule` / `inputSeries`, `runRule`, the `AlertEngine` on a real `Market`, the real editor under the fake DOM):
  - Footprint: the doc's bar (diagonal 3 / stack 1 / sell 0; zero *any* 4 / 1; same price 3 / 1; dominance 3 / 1; POC 101; volume 105, delta 62; 2-tick rows 2 / stack 0); size filter by print 50 and by order 60; browser and server bars equal; history, incomplete and no-tape cases unknown.
  - Statistics: COT 0 / 62 (59.05 %) from the first print, 6 / 72 from the last; duration 10 s, rates 10.5 / 1.1; session 105 → 108 and 62 → 59 from the open; unknown when the run starts inside the session.
  - MBO: the doc's example (iceberg 7, 3; total 7, 10; stop 0, −20); counts by evidence and size; no MBO → null with the reason, stops unchanged; history gap → unknown; SMA(2) of the iceberg series 5 (study of an MBO-derived series).
  - Liquidity: the 6c heatmap example per bar (25 / 30 / −5 / 12 / 18), gap and empty bars unknown, no heat → reason.
  - Options: per-bar values (call volume 6, 4; Summary 0.5, −0.6…), the forming bar's sample never read by a rule; the chart pane unchanged through the delegation.
  - Windows (ES, checked-in calendar): 2026-11-27 early close (12:00 bar in RTH, 15 min to close, window 11:00–13:00 holds 11:00–12:14 only), Thanksgiving merged session (halt, overnight before it, 60 min since open), 2026-12-25 closed, 23:00–01:00 window across midnight, preset London segment, Europe/London window, weekdays, bar number; no calendar → unknown with the reason.
  - Provisional: every always-provisional output refused without the choice and accepted with it; TD Confluence unknown exactly where its `confirmed` output is 0 (both cases occur on the synthetic session).
  - Own studies: the Shift Candle definition's example (+320 → shift, +290 → none) through a rule.
  - Held-out: 10 sessions → 7 / 3; hits 14 / 5; totals +2 / −1 ticks (−12.50 USD held out); one session → none, stated.
  - Count bars equal the chart's BarBuilder on a 3,000-print seeded tape with cancels and corrections (fed in pieces too).
  - Alerts: tick-bar alert fires when the next bar starts, never the past; intrabar fires once provisional, the completed-bar alert still fires and the intrabar one never again; own-study provisional refusal/acceptance; option alerts refused on replays and without the hook, firing with it; a calendar window gives the same bars on the server and in a backtest; an iceberg alert on a market without MBO never fires and is logged once.
  - No future data: 13 inputs at 7 positions equal a run on bars ≤ k with every input cut at bar k's end.
  - A Run's frozen copy of the option series is not changed by later samples.
  - Editor: unavailable MBO outputs and option kind disabled with the reason; provisional checkbox; footprint kind and zero policy; window field error in words.
- `tests/desk-replay-causal.test.mjs` passes, with the step-7b inputs (footprint, COT, MBO, liquidity on the recording's heat columns, session time, own studies) in its replay-at-C = recording-to-C comparison.
- Reverted-change check: with `src/desk/backtest.ts` reverted to main the held-out and frozen-input tests fail (2 of 18); with `src/core/pattern.mjs` or `server/desk/alerts.mjs` reverted the new test file fails to load (its inputs do not exist).
- Not run: any browser (container or Windows), the desk, a real recording outside the test fixture, or live data.

## Limits

- **Chart study inputs from MBO-derived series** are not offered on charts: the chart's input list lives in `chart.ts` (another lane). The series is in `rule-inputs.mjs` and Pattern Builder takes it (also as a study's input).
- **TD Regime (E20) as a rule input** — not built: its confirmation depends on heat columns arriving after a bar's end; per-bar replay of the tracker was not built.
- **Deep Delta "Order" unit** stays refused (needs per-order MBO events, which runs do not hold); the liquidity input is the definitions' MBP approximation, labelled approximate. Heat time is the data clock, prints are source time (as 6c states).
- **Options:** live markets only and only today's series (the gamma service's); backtests of past days and replays have none; classic values only (licensed panes stay in the appendix). Server option alerts need the wiring line above.
- **MBO availability** is the market's state when a Run is made or an alert evaluates, not split by time within a session.
- **Session rows and session totals** (statistics, MBO totals) are unknown for a run's first session unless it starts at the open.
- **Intrabar** evaluation runs at most once per second per alert and only when data arrived; the forming bar's inputs are provisional; signal inputs on a forming count bar are unknown (its end is not known).
- Renko, vol and point-and-figure bars carry no alerts (refused with the reason). The "+ New alert" dialog takes time bars only (count bars come from the Pattern Builder and charts).
- `inputSeries` and the editor were checked under the fake DOM only; no rendered/browser check.

## Desk checklist (Claude; 2026-10-12 replay unless stated; ≤ 10 items)

1. Pattern Builder on the ESZ6 replay: add *Footprint → Buy imbalance rows* (same price, zero *any*) ≥ 1 AND *Time window* 08:30–10:00; Run on 1m — hits only inside the window; no page errors.
2. Same replay: *Order-flow signals / MBO → Iceberg contracts* > 0 runs (recording has MBO) and the iceberg choices are enabled; on a Schwab stock chart they show "unavailable: needs market-by-order data".
3. *Bar statistic → COT from the low* (last print) > 0 on 5m; compare one hit's value with the chart's statistics grid (COT anchor *last*) — equal.
4. Choose *Swing Point (TradeDesk definition) → Provisional swing high*: rule refused until "use provisional values" is ticked.
5. Run with *History days* 5 on a live ES chart: the held-out row shows "first 4 of 6 sessions …" (or the right N) and the JSON export has `results.heldOut`.
6. *Options → Option Summary* on the replay: the part shows "unavailable: no option series for replayed markets"; on live ES with the gamma panel open the choice is enabled.
7. *Liquidity added / removed → Net* within 10 ticks on the replay: values on most bars; a bar inside a recording gap is unknown.
8. Live ESZ6 (or simulator): *Alert on this market* with spec `500T` and *intrabar* ticked: the Alerts panel shows "… on 500T bars (+ intrabar, provisional)"; a fired intrabar alert starts "PROVISIONAL intrabar".
9. Chart → *Alert on a study…* lists TD studies and (live, with option panes) Call/Put Volume and Option Summary; an option alert is refused until the `service.mjs` line is in, then fires.
10. Seek the replay backwards after a Run: results clear as before (step 7a behaviour unchanged).
