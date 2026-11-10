# Handoff — `feat/options-step8b` (wave 2), October 21, 2026

Base: `main` at 609d480 (includes step 8a). Offline only: no Schwab, Rithmic or other provider call was made; all checks use synthetic data and fixtures. Nothing here is desk, recorded-session or live acceptance.

## Visible outcome

- **Gamma panel:** a fourth source, **Schwab futures options (CME, streamed)**, with a prominent badge **REAL-TIME / DELAYED / MIXED / DELAY UNKNOWN** from Schwab's per-record `delayed` flag (also shown for Schwab ETF chains that are marked delayed). New selectors: expiries "nearest 2, excluding 0DTE", a days-to-expiry carry window (0–45, 0–1, 0–7, 2–7, 8–45) and repricer carry r/q. New table "Gamma envelopes and expected move": regime at spot, spot-repriced zero gamma (all roots when several), major/minor envelopes, daily and 30-minute expected move with the ATM IV used.
- **Chart:** gamma level groups in the chart menu (call/put levels, zero gamma, envelopes, expected move); option lower panes **Call/Put Volume** (E32), **Call/Put OI (RT)**, **Option Summary (classic)** (E33 oscillator with regime colours), **Summary GEX history**, and **Option Delta** / **classified Summary GEX** panes that say they need licensed data (appendix) and draw nothing. Source menu gains "Schwab futures options".
- **Preset slots P1–P7** hold the seven option presets until a template is assigned: C/P Σ, C/P L, GAMMA-P, GAMMA-E, OI(RT), GEX-P, GEX-H (each toggles only its own part).
- **Rithmic `cme` source:** CME options are now looked up by product + expiry month (`options`, e.g. ES 202612), not by the future's symbol (`chain`, which Rithmic answers with nothing); `chain` stays as the fallback the simulator answers.

## Changes (rules: [OPTIONS §11–16](../OPTIONS.md#11-spot-repriced-gamma-zero-gamma-and-envelopes-f1402--e24-classic))

| File | Change |
|---|---|
| `src/core/gex.mjs` | `bsGamma`, `gammaAt`, `repricedGamma` (E24 curve, roots, zero gamma, regime), `gammaEnvelopes`, `expectedMove` (E26), `optionAnalytics` (levels `gzero`, `env_*`, `em_*`), `seriesSample` (E32/E33 series), futures-option product table, series-by-date rules, `futuresOptionCandidates`, `fopSymbol`/`parseFopSymbol`, `fopPrice`, `priceFuturesOptions` (Black-76 IV with other-side fallback); `selectChain` gains `ex0dte`, `minDte`/`maxDte` (defaults unchanged). |
| `server/desk/schwab.mjs` | `FUTURES_OPTION_FIELDS`, `futuresOptionFields` (record → named fields + `delayed`), `SchwabStream.subscribeMany/unsubscribeMany`, `SchwabSource.watchFuturesOptions` (one ADD per batch, partial release, re-sent on reconnect), `streaming()`, routing of `LEVELONE_FUTURES_OPTIONS`. No auth change. |
| `server/desk/gex.mjs` | `SchwabFuturesOptionsBoard` (source `schwab-fop`: build list → subscribe → validate by the stream → Black-76 → existing gamma pipeline); `OptionsBoard.lookup` (Rithmic product + expiry); `GexService.analyticsFor` / `addSample` / `seedSeries` (analytics levels and series on every source's result; Schwab series seeded from today's captures); results carry `delayed`, `analytics`, `series`. |
| `server/desk/service.mjs` | one line: `gex-watch` accepts mode `schwab-fop` (not the history path). |
| `src/desk/chart/chart.ts` | lower panes only: `drawOptionPane` and its branch in `drawPane`. |
| `src/desk/chart/study-defs.ts` | `OPTION_PANES`, `optionPaneValues`, `shownGexLevel`, `OPTION_PRESETS`. |
| `src/desk/panels/gamma-panel.ts` | source, delay badge, filters, envelopes/expected-move table. |
| Outside the stated lane (small, needed for wiring) | `src/desk/chart/types.ts` (pane type `opt:*`, gex flags and mode); `src/desk/panels/chart-panel.ts` (level-group filter on the host's gamma result, option panes and source in the menu, gamma watched for option panes, P1–P7 empty slots run the option presets). No edit to `server/desk/market.mjs`, the service history path or replay-engine sources. |

## Checks actually run

- `npm run typecheck` — clean. `npm run build` — succeeds (existing chunk-size warning only).
- `npm test` — 748 tests, 736 pass, 12 fail: exactly the known guarded-environment set (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).
- New `tests/options-step8b.test.mjs` (19 tests; existing tests untouched). Expected values hand-worked or from Python `statistics.NormalDist`, including Hull's Black-76 futures-option example (F = K = 20, T = 4 months, r = 9 %, σ = 25 % → put 1.1166, textbook 1.12), ES ATM/OTM prices → IV → gamma, the repricer at spot (−213,181.57 $/1 %) and its zero gamma (101.72848, independent bisection), expected moves (1.259882 / 0.349428). Edge cases: missing quotes, crossed quote → mark, deep-ITM IV failure → other side, expiry day and the 15:00 CT cutoff, DST (Nov 2 → 21:00 UTC), zero OI, partial grids (silent symbols counted and unsubscribed), another-future records, delayed / real-time / mixed, Schwab streamer unavailable, stock charts, Rithmic `options` vs `chain` (the test fails on the old code, which only sent `chain`), panes through the real chart draw path, preset toggles.
- Note: the desk's normal CDF (A–S 7.1.26, |ε| < 1.5e-7) puts Black-76 prices within ~1e-5 relative of the exact values; IV inversion uses the same CDF, so IV and gamma are self-consistent.

## Limits

- **Futures-option symbols are unverified against a live Schwab stream.** The ES/NQ series codes and the `./` + code + month + YY + C/P + strike format follow the reference and CME's published codes; anything Schwab does not list is detected (silent → "not listed") but a different naming would leave the source empty — the reason line then shows "0/… symbols answered". Holidays are not modelled (a holiday series just stays silent). Whether field 26 is the option's or the future's expiry is unknown: it is only compared (counted), the rule's date is used for ES/NQ.
- Futures-option IV uses live F against possibly delayed option quotes (Schwab NFL): flagged, not corrected. r = 0 by default for Black-76 (as the `cme` source).
- Series start when the desk sees the first chain of the day (Schwab: seeded from today's captures; futures options: from when the board starts; not captured to disk). Replayed charts get no option panes (no live gamma result). Expected-move calibration needs IV history (later). Option Delta and classified Summary GEX stay licensed-appendix rows.
- The gamma source is per market on the server: choosing "Schwab futures options" in the panel also changes the chart's lines for that market (as for the other sources).
- No browser or desk acceptance was run.

## Desk checklist (Claude, on the 2026-10-12 replay and live where stated; ≤ 10 items)

1. Gamma panel source **Schwab futures options** for ESZ6 (live, Schwab streamer connected): shows **REAL-TIME** or **DELAYED**; note which, and the "n/160 symbols answered" count.
2. Same view: levels and the profile appear within ~30 s; IV/gamma sane near the money (ATM IV in the same range as VIX-like levels).
3. NQZ6 with the same source: symbols answer (Q-series codes) or the reason states how many stayed silent.
4. Rithmic source "Options on this future" on ESZ6 (live): reason mentions "options by product + expiry"; if the account lacks CME options data, it says so.
5. Gamma panel envelopes table on ES (Schwab SPY projection): zero gamma, envelopes and expected moves shown with plausible prices; carry window/r-q changes move only the table.
6. Chart menu → Options gamma groups: zero gamma / envelopes / expected move lines appear and disappear independently; call/put levels unchanged.
7. Lower panes Call/Put Volume, OI (RT), Option Summary, Summary GEX history on a live ES chart: bars fill minute by minute; Option Delta / classified Summary GEX show the licensed-data notice.
8. Preset buttons P1–P7 show C/P Σ … GEX-H on a chart with empty slots; each toggles its part on and off without touching studies or drawings; an assigned template still wins.
9. 2026-10-12 replay chart: option panes say "unavailable" (no live gamma), nothing else changes in the replay.
10. No new errors in the desk log with the gamma panel open for 10 minutes on the futures-options source.
