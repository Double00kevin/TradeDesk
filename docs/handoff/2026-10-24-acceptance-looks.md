# acceptance/looks — screenshots for the look steps, and the TPO letters finding (October 24, 2026)

Branch `acceptance/looks` from main 8cc1feb. Harness + one desk label change (TPO short label) + docs. Container checks only — **not acceptance**: the screenshots that count are the ones Kevin's desk run produces on the real recording.

## Visible outcome

`node scripts\acceptance\run.mjs --channel chrome --suite looks` (after the base checks, on the same replay; default 2026-10-12 at 11:58 CT, `--day 2026-10-23` works the same) sets up, for every PROJECT row whose remaining manual step is a look, exactly the view the step describes, saves one named screenshot into the run's `screens\`, and writes `looks.md` beside `report.md`: per screenshot the row(s), what to look for (quoted from ACCEPTANCE / DEFINITIONS / STUDIES) and the numbers the harness re-derives from the recording files with its own expected-side code (never desk code). Every look is reported with status **LOOK**, never PASS (a view that could not be set up is FAIL with the error); LOOKS-RESTORE checks that nothing is left open. `--looks F07.01,E04,dom-volume,…` (look id or row) runs only those.

| Look → screenshot | PROJECT rows | View set up | Numbers printed (harness) |
|---|---|---|---|
| `looks-F07.01-drawings.png` | F07.01 | 14 drawing tools placed with the pointer on a 5 m tape chart at ≥ 14 px per bar, each in its own cell of a 7 × 2 grid (DRAW-TYPES' placements overlap) | every tool's anchors (bar start CT @ price), Fibonacci / projection / fan levels, reward / risk ticks |
| `looks-F07.04-crosshair.png` | F07.04 | two ESZ6 charts + an NQ chart in link group blue, pointer on the top one (one screenshot of all three) | hovered bar and price; expected linked lines (time + price on ESZ6, time only on NQ) |
| `looks-F09.06-tpo-letters.png` | F09.06 | TPO RTH 10 m split letters, price axis zoomed to ≥ 12 px rows at the TPO POC | drawn display and row px, periods / prices / TPOs, POC (middle rule) / VAH / VAL, letters at POC ± 2 rows |
| `looks-F13.03-reload.png` | F13.03, E15 | TD Reload defaults, 1 m, ≥ 14 px, the ±20-tick monitored range in view | auto pull threshold at the newest second (= ST-RELOAD), monitored range |
| `looks-F13.05-wall-dom.png` | F13.05, F08.07, E11 | TD Wall on a 1 m chart beside a DOM with the TD column; best ± 12 ticks in view | per-side wall thresholds and the levels ≥ threshold within 10 ticks (candidates; persistence not re-derived) |
| `looks-E10-wall.png` | E10 | TD Wall on a 1 m chart, ≥ 14 px, best ± 12 ticks in view | as above |
| `looks-E04-swing-hover.png` | E04 | VP-LAY swing legs (Zig Zag 20 t) on 1 m; view panned to the newest completed leg; pointer on its profile at its POC | the last legs: both swings with their confirming bars, volume, POC / VAH / VAL; the hovered leg's expected note; the tooltip text read back |
| `looks-E08-pace.png` | E08 | TD Pace defaults on 5 m, ≥ 14 px | restart and baseline-full time; expected ▲ / ▼ / ◇ / ✕ marks per bar (paceEvents, as STUDY-PACE-EVENTS) |
| `looks-E18-stop-spotter.png` | E18, Flow: Stop Spotter | MBO panel beside a 1 m chart in the same link group (swing-point pools), Stop Spotter list scrolled into view | session sweeps and stop runs (FL-SIG-SWEEPS rule), expected Stop Spotter entries with pools and p95 (stopSpotterOf) |
| `looks-E20-regime.png` | E20 | heatmap preset + Bid/ask spread + Book speed panes: the regime strip | per completed minute d / u / v and class — the harness's own reading of DEFINITIONS#td-liquidity-regime (new `regimeMinutes`, labelled "not a check"); Liquidity Tracker d (= ST-E20) |
| `looks-delta-pct.png` | Flow: Delta % Highlight | lib:tddeltapct defaults, 1 m, ≥ 14 px | highlighted bars with Δ % and ▲ / ▼ |
| `looks-candle-stats.png` | Flow: On Candle Stats | lib:tdcandlestats defaults, 1 m, ≥ 100 px (room for the text) | the expected text per bar ("V 1.2k · Δ +60" format) |
| `looks-annotations.png` | Flow: Annotations Overlay | lib:tdnotes: a note 12 bars back at that bar's close + one before the loaded bars | note time / price / bar; outside 1 |
| `looks-text.png` | Flow: Text on Chart | lib:tdtext "ACC text" 8 ticks over the newest close, line on; the price in view | price and bar |
| `looks-dom-volume-{1-plain,2-side,3-no-side-out,4-percent}.png` | DOM: Volume | DOM VP column per DOM-catalog setting | per price near the last: sell / buy / no side, total, without no side, % of the session |
| `looks-ua-tracker.png` | Named: Unfinished Auction Tracker | built-in UA-T with repaired levels shown, 1 m, levels in view | every unfinished extreme touching the view with the bar that repaired it (ST-UNFINISHED rule) |
| `looks-confluence.png` | Watchlist and confluence, Context: Confluence Identifier | lib:tdconfluence defaults; pointer on the strongest band | price, score, count, confirmed and its members (tape-only sources) |
| `looks-dom-important.png` | DOM: Important Levels | lib:tdimportant (H / L, ONH / ONL) beside a DOM with the Important Levels column | the study's levels at the newest bar (prior levels need `--day 2026-10-23`) |
| `looks-F19.05-high-contrast.png` | F19.05 | High Contrast applied for this page only (Apply), chart + DOM | the theme variables (Kevin's monitors and a pop-out stay his look) |

Not a look on a replay (left as they are): F08.07 / E11 TD ORP projections (≥ 20 sessions of minute history, live), Context: Confluence Identifier's gamma member (Schwab), Flow: Overlay Symbol's two-day overlay (history), F12.02 (optional palette look; row already accepted).

## TPO letters finding (run-191533)

`charts2-tpo-letters.png` showed blocks because **the desk drew blocks, by its documented rule**: letters need price rows ≥ 9 px (`tpoShown`, docs/STUDIES.md TPO Display); on the desk's ESZ6 day auto scale gave shorter rows, so the column fell back to blocks. The harness was wrong twice: `lookTpoSplit` never zoomed the price scale before the screenshot, and LOOK-TPO-SPLIT judged the *setting* (`settings.display === 'letters'`), not what was drawn, so it passed. The footer difference was the label shortened to fit: the full fallback label is "blocks (zoom for letters)", but its short form was "blk" — identical to the Blocks setting's short form, so the picture gave no hint.

Fixes: harness — `ChartUI.zoomPrice` (wheel over the price axis at the TPO POC until rows ≥ 12 px) before the letters screenshot, and LOOK-TPO-SPLIT judges the drawn display (`tpoLettersDrawn`: setting letters, `shown` letters, rows ≥ 9 px). Desk — the short label of the fallback now reads "blk (zoom)" (only the label; drawing unchanged); the rule is stated in docs/CHART.md (profile columns) and STUDIES.md. Container reproduction: a 5 m RTH 10 m split TPO with rows forced to 4 px drew blocks with "TPO 10m RTH blk (zoom) spl VA70%" (before the label change: "blk spl", exactly run-191533's footer); `zoomPrice` took it to 14 px rows and letters were drawn.

## Changes

- `scripts/acceptance/checks/looks.mjs` (new): the suite, its look table and `looks.md`. `run.mjs`: `--suite looks` registered (and `day` passed to suites).
- `scripts/acceptance/lib/chart-ui.mjs`: `zoomPrice`. `checks/charts2.mjs`: TPO letters zoom + `tpoLettersDrawn`; LOOK-TPO-SPLIT text.
- Expected side (harness only, no compared output changed): `expect.mjs tpoProfile` returns `byTick`; `expect-studies.mjs` `unfinished()._levels`, `confluenceTd()._members` (underscore outputs are never compared), new `regimeMinutes`; `checks/studies.mjs` exports `heatSamples`, `restarts`, and the book helpers it now shares (`trackerOf`, `appliedAt`, `reloadThresholdOf`; ST-E20 / ST-E10 / ST-RELOAD use them — same code moved), `stopSpotterOf()._events`.
- `matrix.mjs` / `study-matrix.mjs`: the look rows' manual steps name their screenshot; ACCEPTANCE gains one paragraph on `--suite looks`; docs/ACCEPTANCE.md regenerated. RUNBOOK one line.
- `src/desk/chart/chart.ts`: TPO short label "blk (zoom)" for the fallback. Tests: `tests/desk-tpo.test.mjs` (fallback at 4 px: blocks, both label forms say zoom, the Blocks setting's "blk" unchanged; wheel over the axis to ≥ 9 px draws the letters in their split columns), `tests/acceptance-looks.test.mjs` (look table ↔ matrix rows and screenshot names, looks.md, `tpoLettersDrawn`, the regime reading on the DEFINITIONS validation example incl. restart and range-only, unfinished levels, Stop Spotter events, confluence members).

## Checks actually run (container; synthetic fixture — not acceptance)

Hub from this branch on a scratch runtime (`TRADEDESK_DESK_RUNTIME`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8794), headless Chromium from `/opt/pw-browsers`; fixture `make-fixture.mjs --day 2026-10-12 --from 13:20 --minutes 220 --instruments 3` (ESZ6, NQZ6, YMZ6, 08:20–12:00 CT) + `flow-fixture.mjs` sweeps.

- `run.mjs --suite looks --source sim --headless`: every screenshot produced, `{ PASS: 22 (base + LOOKS-RESTORE), LOOK: 19 }`, ~7 min. Viewed: drawings grid, crosshair (linked time + price on ESZ6, time only on NQ), TPO letters, E04 tooltip ("from swing low 6488.00 at 08:18 (confirmed by the bar of 08:54) to swing high 6494.75 at 08:54 (confirmed by the bar of 08:55)" = the harness's numbers), Stop Spotter section in view ("No probable stop runs this session yet" = harness: none), regime strip, candle stats text, DOM VP per setting (side split, %), text at its price, High Contrast.
- `run.mjs --suite charts --charts lookTpoSplit`: LOOK-TPO-SPLIT PASS (letters drawn).
- `npx tsc --noEmit -p .`, `npm run -s build`: clean. `npm test`: 1417 tests, 1405 pass, 12 fail — exactly the known guarded failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).

Limits: the fixture has no walls, reload bands or Stop Spotter entries and its pace events are many — those screenshots prove the setup, not the features; the desk's recording decides. E08 events need the 30-min baseline (2026-10-12 has < 5 min after it: use `--day 2026-10-23`). The regime numbers are the harness's reading; a differing cell is judged from d / u / v.

## Desk checklist (Kevin's PC)

1. `node scripts\acceptance\run.mjs --channel chrome --suite looks` → open `runtime\acceptance\<date>\run-<time>\looks.md`; judge each screenshot against "Look for" and the numbers.
2. `node scripts\acceptance\run.mjs --channel chrome --suite looks --day 2026-10-23 --looks E08,dom-important,F09.06` for the pace marks and prior levels.
3. Optional: `--suite charts --charts lookTpoSplit` to see LOOK-TPO-SPLIT judge the drawn letters on the real ESZ6 day.
