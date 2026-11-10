# Chart residuals batch 2 — `feat/residuals-chart2` (October 22, 2026)

Cloud session, offline only. Started from `main` 6a1e265 (replay engine v11; no replay-engine source changed, so the engine
version, keyframes and checkpoints are unaffected). Every remaining chart-lane code item of the request is built, with
TradeDesk definitions written first where marked (def). **Offline-verified only** — synthetic fixtures on the real compute
paths; no browser, Windows, recording or live acceptance.

## Visible outcome

- **Studies dialog → Input** offers MBO-derived series (iceberg / stop-run contracts per bar, session totals, signal counts by
  kind) for any series study; icebergs say why when the market has no MBO book.
- **Heatmap settings** gain *Book levels drawn*: all / MBP only / MBO only.
- **TD Wall / Reload / Liquidity Scan / Liquidity Tracker** (and Stop Spotter, cumulative iceberg/stop, MBO inputs) update on
  book-only (signal-only) changes, at most twice a second — no print needed.
- **TD Wall** bands are thicker for bigger walls (2–14 px by peak ÷ threshold). **TD Reload** has *Monitored prices*.
- **Hedging column and GEX overlay** use the gamma panel's selection and carry for the same market (else the definition
  default) and say which; the chart refetches within a second of a new capture / replay minute / selection change even when
  it is not redrawing.
- **Continuous series** also on minute-history time charts, with a roll rule choice (default date rule, Sessions panel date
  rules, volume crossover); ratio-adjusted bars are drawn and read at exact prices.
- **Stocks:** symbol changes and mergers (new table type) join the older symbols' history in the chart.
- **Tick counts** across variable tick bands in reward / risk, the footprint row hover and the DOM spread / change helpers.
- **Disabled-feature reasons** (capability matrix) are written on the chart / heatmap plot for features in use.
- **Reload** keeps each chart's zoom, follow and right-edge time. **Keyboard:** Shift+←/→/Home/End bar cursor with a read-aloud
  live region, a named plot and a visible focus ring. A **group Inspector** opened while the chart sits in a background tab starts
  on its newest bar.
- **Profiles:** *Floating profile* study (a draggable box over the plot); developing POC / VA on composites and typed ranges;
  naked levels of TPO composites; IB extensions from the midpoint / opposite edge / open; the footprint size filter on the
  visible and floating profiles.
- **Readout:** "possibly halted (inferred from a silent tape …)" after 30 s without prints while open.
- **11b studies:** "revised / withdrawn (correction)" on confirmed marks and zones; recording gaps (> 5 s inside a session)
  stop windows across them; Confluence takes gamma levels; Divergence takes Deep Delta; ORP leaves early-close sessions out of
  its calibration by default.

## Changes (by file)

- `src/desk/chart/chart.ts` — MBO inputs (`mboInput`), book/signal study refresh (`bookStudyRefresh`, `BOOK_STUDY_MS` 500),
  gamma-result refresh for Confluence, Wall thickness (`wallBandPx`), Reload monitored prices (library parameters checked, the
  list passed to the definition's calculation), gamma choice in `hedgingNow` / overlay data, continuous intraday + roll rule +
  exact ratio OHLC (`ohlcOf`, `exactPriceText`), symbol / merger joins (`joins`, `requestSymbolHistory` host), `rowTickText`,
  `featureStates` / disabled notices, `viewState` / `restoreView` / `readTimeView`, keyboard bar cursor (`barCursor`,
  `barSpeech`, `accessibleName`, live region), floating profile (`drawFloatProfile`, drag), developing on composites / ranges,
  TPO composite naked, IB extension references, size-filtered visible VP, silent-tape halt span, C6 revisions
  (`trackRevisions`), Confluence gamma market (`confluenceMarket`).
- `src/desk/chart/revisions.ts` (new) — C6 snapshot / diff / apply for 11b marks and zones.
- `src/desk/chart/study-defs.ts` — `MBO_SOURCES`, `mboSourcePart`, `chartSourceUnit`; `parseMonitoredPrices` and the Reload
  field; `vpfloat` study; IB *Extensions measured from*; Visible VP / floating size-filter toggles.
- `src/desk/chart/options-chart.ts` — `gammaChoiceOf`, `gammaChoiceText`; `chartHedging` takes the choice.
- `src/desk/chart/adjust.ts` — volume rule and intraday continuous series in `continuousHistoryOf`, `exactOhlc`,
  `CHART_ROLL_RULES` / `chartRollRule`, `symbolJoins` / `joinSymbolRows`.
- `src/desk/chart/series.ts` — `silentTapeHalt`. `src/desk/chart/drawings.ts` — band ticks in `rewardRisk`.
- `src/desk/chart/types.ts` — `rollRule`.
- `src/desk/panels/chart-panel.ts` — heatmap *Book levels drawn* (`HEAT_BOOK_FIELD`), gamma choice + 1 s option polling,
  continuous history (rule, intraday, rolls before the window dropped), roll-rule menu, `requestSymbolHistory`,
  `capabilities`, saved view, Inspector providers, Reload tick size to the form check.
- `src/desk/profiles.ts` — `developingKeys`, `sizeFilteredProfile`, typed ranges carry `devScope`. `src/desk/levels.ts` —
  `contributions` exported (no behaviour change). `src/desk/tpo.ts` — `tpoCompositeNaked`. `src/desk/ib.ts` — extension
  references (`IB_EXT_REFS`, `extRef`).
- `src/core/ownstudies.mjs` (11b only) — `barGapFlags` (C7) in Effort, FVG, Gap Detector, Shift Candle, Divergence;
  `sessionDeepDelta` and indicator `deepdelta` (+ `ddMin`); Confluence `gamma` source; ORP `earlyClose`.
- `src/core/ownflow.mjs` — one field: TD Wall zones carry `weight` (peak ÷ threshold) for the drawing.
- `src/core/reference.mjs` — `bandTickCount`, `onBandGrid` (not a replay-engine source).
- `src/core/corporate-actions.mjs` — `readActions` accepts `merger` rows.
- Small, outside the listed files but not owned elsewhere: `src/desk/context.ts` (gamma choices, Inspector providers),
  `src/desk/panels/gamma-panel.ts` (publishes its selection / carry), `src/desk/dom.ts` (optional `inst` on `spreadInfo` /
  `changeFrom`; dom-panel untouched), `src/desk/alert-rules.ts` (refuses MBO inputs with the reason), `src/desk/desk.css`
  (focus ring).
- Docs: `docs/DEFINITIONS.md` new section [Chart residuals 2](../DEFINITIONS.md#residuals-chart2); stale lines updated in
  `docs/STUDIES.md`, `docs/CHART.md`, `docs/HEATMAP.md`.
- Tests: `tests/desk-residuals-chart2.test.mjs` (new, 29 tests). No existing test changed.

## Definitions written (docs/DEFINITIONS.md#residuals-chart2)

Merger treatment with symbol changes (F18.04) · floating profile (F09.04) · developing levels on composites and typed ranges
(F09.04 / F09.05) · naked levels of TPO composites (F09.05) · other IB extension references (F09.06) · the size filter on other
studies (F09.02) · halt inferred from a silent tape (F06.06) · ORP early-close sessions (E11) · C7 for bar studies and Deep
Delta as the divergence indicator (E09 / F08.09). Each with a validation example the tests run.

## Checks actually run

- `npm run typecheck` — 0 errors. `npm run build` — built (the usual chunk-size warning).
- `node --test tests/desk-residuals-chart2.test.mjs` — 29 / 29 pass.
- Focused regression: chart, profile, TPO, IB, studies-step5, 11a / 11b / 11c, pattern-step7b, DOM 6b, sessions 10b,
  reference 10a, workspace 10c, Oct 18 / 21 fixes — 320 / 320 pass.
- Full `npm test` (Linux container): 1,011 tests, 999 pass, 12 fail — exactly the known guarded-environment failures (S02 ×2, S03 ×2,
  H08 ×2, M06, M07 ×2, A05 ×3); `tests/desk-replay-causal.test.mjs` passes (re-run on its own after the reverted-change checks).
- Expected values were worked by hand first (in the test comments). Reverted-change runs actually done: with the book-study
  refresh, the C6 tracking, the composite developing branch, the Inspector providers, the C7 gap rule or the ORP early-close
  filter switched off, its test fails (6 / 6); every other new test checks behaviour that did not exist before (a new
  setting, field or output).

## Items

| Item | State | Note |
|---|---|---|
| F08.02 MBO-derived chart study inputs | done | `mboSeries` on chart bars; icebergs need MBO; alerts refuse (rules take it). |
| F12.01 heatmap "book" control | done | all / MBP / MBO by each column's recorded MBP range. |
| E10 / E15 / E16 / E20 recompute on book-only updates, throttled | done | 500 ms wall time; also signal-only for signal studies. |
| E10 / F08.07 / F13.05 Wall thickness by peak | done | 2–14 px by peak ÷ threshold (`weight` from ownflow). |
| F13.03 / E15 Reload monitored prices | done | chart setting only (rules / alerts do not carry it). |
| F14.04 / E29 / E28 gamma selection and carry; refetch without redraw | done | via the gamma panel of the same market; else default. |
| F18.03 continuous intraday, volume rule, exact ratio | done | exact drawing / readout; calculations keep grid ticks. |
| F18.04 symbol changes joined; merger (def) | done | merger joined only into a new company (stated otherwise). |
| F17.02 / F01 band-aware tick counts | done (helpers) | reward / risk, footprint row hover, DOM helpers; see limits. |
| F17.03 disabled-feature reasons in chart and heatmap | done | features in use; disabled written, limited in data. |
| F19.01 horizontal view saved | done | spacing, follow, right-edge time. |
| F02 chart-internal keyboard access | done | bar cursor, live region, name, focus ring. |
| F07.04 group Inspector from a background tab | done | newest bar of a chart in the group. |
| F09.04 floating profile (def) | done | on-chart floating box (not a separate desk panel). |
| F09.04 / F09.05 developing on composites / typed ranges (def) | done | |
| F09.05 naked levels of TPO composites (def) | done | POC (+ VAH / VAL); no nodes. |
| F09.06 other IB extension references (def) | done | midpoint, opposite edge, open. |
| F09.02 size filter for other studies (def) | done (part) | visible VP and floating profile; not session layouts / TPO. |
| F06.06 halt from a silent tape (def) | done | inference only, newest bar's readout. |
| C6 marks on 11b bar studies | done | marks and zones; value series unchanged. |
| C7 "> 5 s while open" for bar studies | done (part) | Effort, FVG, Gap, Shift, Divergence; others listed below. |
| Gamma levels as Confluence sources | done | chart only (from the gamma result's capture). |
| Deep Delta as the Divergence indicator | done | large-print session CVD (ddMin). |
| ORP early-close sessions (def) | done | skipped by default, counted; "include" option. |

## Limits

- **Offline only**; no browser rendering check (fake DOM), no Windows / desk / recording / live acceptance; no cost measured.
- `OWN_STUDIES_VERSION` stays 1: the 11b test asserts it and existing tests are extend-only. With a calendar installed ORP now
  leaves early-close sessions out by default, and with a market the bar studies honour recording gaps — **bump it to 2 at
  merge** (and that assertion).
- Band ticks: range / Renko / P&F bar sizes, the spread pane, price-axis steps and tick-distance study parameters stay in
  engine-grid units; the DOM shows band ticks only once dom-panel passes `inst` to the helpers (DOM lane).
- C7 not applied to Session Imbalance, Volume Swing, Imbalance Rejector, Confluence, ORP or Auction Gap; rules / alerts
  (no heat columns) never see gaps. C6 compares confirmed items only when the store's correction sequence rises; a seek is not a
  correction.
- Gamma choice: the most recently set gamma panel of the same market wins; a chart with no such panel uses the default. The
  chain request itself is the whole chain (the column selects from it); only the heatmap request carries the selection.
- Continuous series: a roll on the first loaded day cannot be adjusted (no common daily bar before it); the volume rule refuses
  when the chain's roll is not decided by the clock. Ratio exactness is for drawing / readout only.
- Merger joins assume the table is right (no provider data); a merger into an acquirer is never joined.
- Silent-tape halt uses the data clock (live: the computer's clock) and prints only; it does not read the book.
- Floating profile: no naked levels / nodes on it; the size filter applies to its visible scope only.

## Desk checklist (≤ 10, 2026-10-12 replay)

1. ES chart: add *Moving average* with Input "MBO-derived: Stop-run contracts…": a lower pane with values; iceberg input on a
   market without MBO shows the reason.
2. Heatmap settings → *Book levels drawn* MBO only: only levels beyond the MBP range remain.
3. Add TD Liquidity Scan, pause the replay between prints: the pane still updates (book only); TD Wall bands differ in thickness.
4. TD Reload with *Monitored prices* set to one price: bands only there; an off-grid price is refused on save.
5. Gamma panel (NQ, live) set to ±2 % / DTE 0–7 / r 4 %: the chart's hedging column hover names "gamma panel's selection".
6. 5-minute ES chart, Continuous series back-adjusted, roll rule Volume: roll mark and label; ratio-adjusted readout shows
   exact decimals.
7. Reload the desk: a scrolled-back chart reopens at the same right-edge time and zoom.
8. Click a chart, Shift+←/→: the crosshair moves bar by bar, the Inspector follows; Escape leaves it.
9. Floating profile (visible bars): drag its title strip; it stays where dropped after reload.
10. Divergence (TD) with indicator Deep Delta and Confluence with the GAMMA levels on: both draw without errors.
