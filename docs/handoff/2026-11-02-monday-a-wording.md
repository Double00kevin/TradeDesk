# Monday fix batch, Phase A — what the screen says — November 2, 2026 (`monday-a-wording`)

**STATUS: IMPLEMENTED, focused checks below; NOT merged, NOT installed — the parent session merges and installs after the close.** Items 1, 2, 5, 8, 9, 10, 12 and 15 of the [Monday findings](2026-11-02-monday-findings.md). No calculation changed anywhere: every number on the desk is the same as before; only sentences, a hidden row of buttons, and which history a 15-second chart asks for.

## 1. What happened, in plain words

On Monday morning Kevin and Claude went through the desk after the weekend installs and found a handful of places where the screen said something wrong, said nothing, or used a code word. This batch fixes the wording items; Phase B (hub numbers) and Phase C (housekeeping) are built in parallel on other branches.

| # | What Kevin saw | What the screen says now |
|---|---|---|
| 1 | An SPCX chart on Alpaca wrote "Disabled — Gamma / options needs option greeks / open interest …" while the Schwab gamma levels were drawn right under it. | Nothing: the chart now asks the gamma service whether it found an option chain for this market (it had: Schwab, by ticker). The warning stays only when no option source could be found, and then reads "Disabled — Gamma / options: no option source could be found for this market. …". |
| 2 | Select instrument on the Alpaca source: "Search unavailable: unsupported-on-alpaca". | "Name search is not available on the Alpaca source: it looks up exact tickers only. The exact ticker shown above can be selected." The exact-ticker row above it was always selectable; now the dialog says so. |
| 5 | The gamma panel's "From last" column read +304 then +299 ticks for the same wall on one chain. | The column is "From live print"; its hover says: ticks from this market's live print (the last trade on the chart), not from the chain's underlying last, so the same level reads a different distance as prints arrive. The numbers are unchanged. |
| 8 | The dialog kept the CME product buttons (ES, MES, NQ … BTC, MBT) on "US equities" / Schwab / Alpaca. | The buttons are hidden there; one line replaces them: "US stocks and ETFs: type the exact ticker (for example SPY or SPCX). The futures product buttons apply to the CME exchanges." |
| 9 | Choosing SPY on one chart switched the heatmap, the gamma panel, the DOM and the other chart too. | The dialog opened from a linked chart or DOM carries one line: "Selecting changes every linked panel (link group green): the other charts, the DOM, heatmap and gamma panels in that group switch to the same instrument." The linking itself is unchanged; the "+ Add instrument" and scanner dialogs, which link nothing, carry no line. |
| 10 | A Schwab chart showed ΣV 0, an empty "Volume (shares)" pane and an empty session profile, with no word why (the DOM said it). | The chart writes the DOM's sentence for the volume pane and the session / visible profile: "Disabled — Volume needs individual trades. Individual trades: Schwab level 1 carries no individual trades: volume is the cumulative total. Prints for US stocks come from the Alpaca source (pick it in the instrument dialog)." A long line wraps onto a second line instead of being cut. |
| 12 | The heatmap panel on Schwab SPY stayed empty with "Regime: no data (gap)". | "Heatmap: not fed on this source — the Schwab books arrive as one snapshot a second, which feeds the DOM and the book column but not the heatmap (it needs a continuous depth feed)." Shown while no heat column has arrived on a source whose depth is not a continuous feed; the regime label returns if columns ever arrive. |
| 15 | The ESZ6 15-second chart said "prev close: not loaded" while the 5-minute chart showed "vs prev close 7614.50 (10-30)". | The 15-second chart shows the same "vs prev close 7614.50 (10-30)". Cause: a chart whose bars are shorter than a minute never asked for history (a minute row cannot be split into 15-second bars), so it never saw the previous session. It now asks for the same 1-minute rows the minute charts load and keeps them only for this readout line — none of them is drawn. |

## 2. Changes

| File | Change |
|---|---|
| `src/core/capabilities.mjs` | `gammaFeatureState(matrix, gex)`: a resolved gamma result (status ok, any source) → enabled; stale / loading → limited; none → the matrix's verdict, a disabled one in plain words. `heatmapFeedText(matrix)`: the "not fed" sentence from the depth row (null for continuous, synthetic or replay depth). New feature row `volume` (needs individual trades). The Schwab `trades` row now ends "Prints for US stocks come from the Alpaca source (pick it in the instrument dialog)." |
| `src/desk/chart/chart.ts` | `featuresInUse` adds `volume` (volume pane) and `profile` (session / visible column); `featureStates` judges `gamma` with the host's gamma result; `drawDisabledFeatures` wraps a line onto a second line (`wrapLines`); `regimeNow` shows the heatmap feed sentence while the store has no heat columns; sub-minute charts request the 1-minute history as a reference (`requestReferenceHistory`, kept in `refHistory`, reset with the store and the bar type) and `markerSpans` falls back to it for "vs prev close". |
| `src/desk/chart/series.ts` | `prevSessionCloseFrom(ref, bar, sessionOf)` and `wrapLines(text, max, maxLines)`. |
| `src/desk/context.ts` | Pure, tested sentences: `searchUnavailableText`, `quickProductsShown`, `US_EQUITIES_NOTE`, `linkedNoteText`. `pickInstrument(doc, current, { linked })`: hides the product buttons and shows the US note on US equities / Schwab / Alpaca (also when the source or exchange changes), shows the link note when the caller passes its link group, explains a failed name search. |
| `src/desk/panels/chart-panel.ts`, `src/desk/panels/market-panel.ts` | Pass their link group to the dialog. |
| `src/desk/panels/gamma-panel.ts` | The levels table's last header is "From live print" with the hover sentence (`FROM_LIVE_PRINT`, `FROM_LIVE_PRINT_TITLE`). |
| `tests/desk-monday-a-wording.test.mjs` (new) | 13 tests, one or two per item: the capability decisions with hand-written expected sentences; the chart writing or not writing each line; the dialog driven on the fake DOM (source → Alpaca, typed SPY, the failed search, the exact row chosen); the gamma panel header and the +304-tick distance; the heatmap label in the readout and strip; the 15-second chart's request (3 days, 60-second rows), no drawn history bar, and "vs prev close 7614.50 (10-06): +0.50 (+0.01%)" equal to the 5-minute chart's on the same rows. |

Not changed: `server/desk/*` (Phase B / C files untouched), `src/desk/dom.ts`, the Connection & recording dialog, any calculation, the replay engine.

## 3. Checks actually run (offline, in the worktree; the live desk untouched)

- `npx tsc --noEmit`: clean.
- `node --test tests/desk-monday-a-wording.test.mjs`: 13/13.
- Related files: `desk-residuals-chart2` (the existing F17.03 disabled-feature test), `desk-alpaca`, `desk-schwab-capabilities`, `desk-chart-step4-bars`, `desk-residuals-panels`, `desk-residuals-tape-dom2`, `desk-dom-step6b`, `desk-look-defects`, `desk-reference-step10a`, `desk-residuals-adapters`, `desk-chart-residuals`, `desk-chart-history`, `desk-residuals-final`, `desk-heatmap-step6c`: 238/238.
- The full local gate (`node scripts/ci/local-gate.mjs`) on the exact head: posted on the PR.
- **Not seen live.** The first live look is on the desk after the install — checklist in section 5.

## 4. Decisions made while building (for Kevin to confirm or change)

- **Item 1 judges by the gamma service's answer**, not by the trade source's row: that is what is drawn on the chart. A `stale` result (levels from an older capture) and a `loading` one are "limited" (noted in the canvas data, not written on the plot). The instrument details' capability table still shows Alpaca's own row ("Not used: option chains, Greeks and open interest come from Schwab (gamma)"), which is a fact about the source.
- **Item 10 wraps** a disabled line onto a second line (14 px under the first) when the plot is too narrow for the whole sentence; before, the sentence was cut with "…" and the Alpaca part fell off on a 900 px plot. The DOM's own lines are unchanged.
- **Item 12** keeps the regime label whenever the store has any heat column, so a source that later feeds the heatmap is not mis-described. Replays keep their existing coverage label "no depth recorded".
- **Item 15** asks for the 1-minute rows (the minute charts' own request shape, 3 history days by default), so the readout's reference is literally the same series. On a sub-minute chart nothing of that history is drawn: a 15-second bar cannot be made from a minute row without inventing prices.
- **Item 9's sentence names the link group's colour** (green, red …), which is the dot on the panel's toolbar. "Default" at the top right is the workspace's name, not the link group.

## 5. Desk checklist (after the install, during market hours)

1. SPCX chart on Alpaca with gamma levels on: no "Disabled — Gamma" line; the Schwab levels drawn. Turn the gamma source to "Options on this future (Rithmic)" on a stock: the plain "no option source could be found" line.
2. Select instrument, source Alpaca: no product buttons, the US note; type `SPY`: the exact row and the "Name search is not available on the Alpaca source" sentence; selecting the row works.
3. Open the dialog from a linked chart: the link-group line; from the watch list's "+ Add instrument": no line.
4. Gamma panel: last column "From live print", hover sentence; the tick distances unchanged.
5. SPY chart on Schwab with the volume pane and session profile: the two "Disabled — Volume …" lines, the Alpaca part visible on a second line where needed.
6. The heatmap panel on Schwab SPY: "Heatmap: not fed on this source — …" in the status line instead of "Regime: no data (gap)".
7. ESZ6 15-second chart: "vs prev close 7614.50 (10-30)" (Friday's close on Monday), same as the 5-minute chart; no history bars among the 15-second bars.

## 6. Limits

- Everything above is offline evidence on synthetic fixtures; nothing was seen on the live desk. The checklist is the live proof.
- The dialog's product-button rule is "US equities, or the Schwab / Alpaca source"; an adapter-declared source on a futures exchange keeps the buttons.
