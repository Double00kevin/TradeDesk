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

---

# acceptance/looks2 — the remaining looks made judgeable (October 24, 2026, later)

Branch `acceptance/looks2` from main b76f078 (origin/main 1295905 merged in). PROJECT's F08.06 hold ("STUDY-PACE-EVENTS expected side has the lookback-restart issue", PR #61) is addressed here. Harness + one read-only acceptance-hook field + docs. Container checks only — **not acceptance**. Answers the independent reviewer's verdicts on the Oct 24 desk looks (run-020905 = 2026-10-12, run-021545 = 2026-10-23): every look stays status LOOK.

## Visible outcome, per look

| Look | Reviewer | What changed | What looks.md now prints |
|---|---|---|---|
| F13.03 / E15 TD Reload (both days) | CANNOT-JUDGE: no band in the window, no expected list | New harness reading `ReloadReading` (expect-studies, DEFINITIONS#td-reload step by step; auto threshold = ST-RELOAD's rule, rolling median). `findBook('reload')`: the primary's page heat columns at the target (the ≈ 30 min the desk's study reads); none → a **whole-day scan** of the primary, then of each other replay instrument (synthetic 250 ms sampling, incremental MBO level totals; ≈ 5 s per fixture instrument), and either the band is in another instrument's held window at the target, or the **replay is sought** there (band end + 2 min) and back to the target afterwards. Chart on that instrument, band end 15 bars from the right edge, price ± 10 ticks | where it looked (per instrument and day), the view, and every band of the page-column reading at that clock: side, price, confirmation, ×reloads, pulled / consumed, end (through / inactive / gap) and time; the threshold. "No band on <day> for any of the N instruments" when none |
| F13.05 TD Wall + DOM TD (10-12), E10 TD Wall (10-12) | CANNOT-JUDGE: no wall | `WallReading` (DEFINITIONS#td-wall, per second: candidate → confirmed after 10 s, traded / peak / absorbed, held / broken / pulled (MBP rule) / expired / gap). E10 frames a confirmed wall (an ended held / broken / pulled one preferred); F13.05 needs one **active at the clock** (seek to confirmation + ≤ 10 s) so the DOM's W row exists; DOM centred on it | every wall (and live candidate) with candidate / confirmation times, threshold, peak, traded, absorbed %, end and time; F13.05 also the expected W / w rows at the clock and the DOM's TD rows read from the page |
| dom-important (10-12 FAIL, 10-23 CANNOT-JUDGE) | DOM column kept defaults; "prior session not loaded" | The DOM's catalog is set to the chart's set (H / L and ONH / ONL on; prior and open are its defaults). The look opens its own replay of the primary from its previous recorded session (charts2 twoSession, closed afterwards), because **the run's replay opens only the recording day from 00:00 UTC (19:00 CT the evening before): no earlier session and not the current session's first two hours** — why 10-23 said "prior session not loaded". Both views centred on the level nearest the last price | the expected level list (PDH … ONL, several at one row joined), the centred level, the DOM column's values read from the page; or why no earlier session was recorded |
| confluence | CANNOT-JUDGE: no status line or hover | The study is added twice with the same settings: on the price chart (bands labelled "×score members") and in a lower pane (status line price / score / count / confirmed). With no band at the defaults a second chart at ST-CONFLUENCE's other setting (tolerance 12, 2 types) → `looks-confluence-2-tol12-min2.png` | count / strongest / every cluster at the newest bar with its members and exact prices (new `confluenceTd()._clusters`), for both settings; which sources a one-day replay has |
| E20 regime strip | 2 boundary cells need d / u / v | New read-only hook field `regime(id)` (acceptance-hook.ts: the chart's shared `regimeOf` minutes — status, depth, updates/s, range, d, u, v, class, regime). Each minute whose desk class / regime differs from the harness's is hovered on the strip (≤ 4, `looks-E20-regime-hover-HHMM.png`, tooltip text read back) | per minute desk vs harness: class, regime, d / u / v and the raw depth / upd/s / range, ≠ on differing minutes, the desk's C7 gaps. Note: the desk's tooltip shows only the class, and its u comes from the 2 s columns (mean e) — the harness's from the 250 ms columns |
| dom-volume | "no-side out" byte-identical | The ladder is centred (↑ / ↓, follow off) on the price with no-side volume nearest the last price before the four settings | session no side total, the no-side prices nearest the last, per price around the centre [sell / buy / no side] → total · without no side · % (both bases); or "no no-side prints in the session" |
| F19.05 High Contrast | no pop-out | After the chart + DOM shot the chart is popped out (the desk's Pop out), its window captured → `looks-F19.05-high-contrast-popout.png`, then closed (the panel returns) | theme variables of the main window and of the pop-out |
| E08 TD Pace (coordinator item) | harness restart 10:43:00 on 10-23 was its own look-back start | `studies.mjs paceRestartAt`: the newest C7 restart from the page's 2 s heat columns over the whole replay (gaps, book images, stale book, session starts — ST-E08's rule), else the tape's first print; used by the E08 look and charts2 STUDY-PACE-EVENTS (was target − 75 min) | the restart with its reason; expected marks / I from the full baseline |
| delta-pct | glyph direction | text says "▲ under the low" / "▼ over the high" (DEFINITIONS; the desk fix is PR #60) | — |

Charts suite (coordinator item): **STUDY-DD-ORDER** now uses a 1-minute chart and plays only until 55 s into the first bar the order feed covers from its start (it starts at the paused target): on a busy full day the 5-minute variant's bar began up to 5 min after the feed start and the feed's 50,000-row window had dropped it (2026-10-23 ESZ6: feed from 17:00:04Z, bar 17:00, the desk rightly showed unknown). Same rule judged.

## Changes

- `scripts/acceptance/lib/expect-studies.mjs`: `RollingMedian`, `ReloadReading`, `WallReading`, `bookReadings` (printed, never compared), `confluenceTd()._clusters`.
- `scripts/acceptance/checks/looks.mjs`: book views (`bookAt`, `dayScan`, `findBook`, `seekTo` / `restoreClock`, `frame`), `domCentre`, the rewritten F13.03 / F13.05 / E10 / E20 / confluence / dom-important / dom-volume / F19.05 / E08 looks; `--looks-scan day|target`.
- `scripts/acceptance/checks/studies.mjs`: `paceRestarts` exported, `paceRestartAt`. `checks/charts2.mjs`: STUDY-PACE-EVENTS restart, STUDY-DD-ORDER 1-minute window.
- `scripts/acceptance/checks/book-fixture.mjs` (new, container self-test input only): plants one TD Wall (ESZ6 10:00 CT) and one TD Reload band (NQZ6 11:45 CT) in a synthetic fixture.
- `src/desk/acceptance-hook.ts`: read-only `regime(id)`. `matrix.mjs` (ACCEPTANCE preamble, STUDY-DD-ORDER text) → docs/ACCEPTANCE.md regenerated; RUNBOOK one sentence.
- Tests (`tests/acceptance-looks.test.mjs`): RollingMedian; TD Reload reading on DEFINITIONS' validation (removal 110 / consumed 20, reload, removal 100, band at 13.0 s; a book image at 11 s → none; through; auto threshold warm-up); TD Wall reading on DEFINITIONS' validation (confirmed 10 s, 160 / 260 not pulled, held at best 5004; the pulled variant; restart → gap / dropped candidate); confluence clusters.

## Checks actually run (container; synthetic fixture — not acceptance)

Fixture `make-fixture.mjs --day 2026-10-12 --from 13:20 --minutes 220 --instruments 3 --prev-day 2026-10-09 --prev-from 18:00 --prev-minutes 40` + `flow-fixture.mjs` + `book-fixture.mjs`; hub from this branch on that runtime (port 8797), headless Chromium `/opt/pw-browsers`.

- `run.mjs --suite looks`: every look produced its screenshots (27 files incl. 2 E20 hovers, the confluence second chart and the pop-out); base checks PASS; LOOKS-RESTORE PASS. Viewed: F13.03 framed NQZ6's planted band at the target (desk label "reload ×3 · pulled 10850 / c…" = harness ×3, pulled 10850, inactive 11:46:41); E10 sought to 11:44:21 (desk label "bid wall 2539 · absorbed 0% · pulled (MBP) · thr 1595" = harness); F13.05 sought past the target to 11:58:52, DOM TD "W" at 6493.00 = harness; dom-important on the two-session replay: DOM Lvls PDH H / PDC / ONH / pVAH / pPOC / pVAL / OPEN / L ONL / PDL at the harness's prices; confluence band "×3 IB L, VWAP, dev POC (provisional)" = harness cluster; E20 hovers 11:44 / 11:46 (desk Active, harness Normal: desk u 1.96 vs 1.49 — the 2 s vs 250 ms column reading); pop-out in High Contrast.
- `--suite charts --charts deepDeltaOrder,paceEventsCheck`: STUDY-DD-ORDER PASS (feed 16:57:58, bar 16:58), STUDY-PACE-EVENTS PASS (restart = first print, 399 events).
- After merging origin/main (look defects #60, book warm-up chain #62; the day scan now starts from the warmed-up books as heatSamples does), hub restarted on the merged code: `run.mjs --suite charts,looks --charts deepDeltaOrder,paceEventsCheck` → `{ PASS: 25, LOOK: 19 }` (STUDY-DD-ORDER and STUDY-PACE-EVENTS PASS, every look's screenshots, LOOKS-RESTORE PASS).
- `npx tsc --noEmit -p .` and `npm run -s build` clean; `npm test` 1448 tests, 1436 pass, 12 fail — exactly the known guarded failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).

Limits: the readings are market-by-price (no MBO pull rule / refresh); the day scan's synthetic sampling only locates a feature, the printed list is the page-column reading at the chosen clock; seeks on a full MBO day take the desk's seek times (keyframes: seconds). The confluence pane status line printed the price rounded ("6490" for 6489.75) on the fixture — a desk formatting point for the PM to see on the desk shot.

## Desk checklist (Kevin's PC)

1. `node scripts\acceptance\run.mjs --channel chrome --suite looks --looks F13.03,F13.05,E10,E20,confluence,dom-important,dom-volume,F19.05,E08` (2026-10-12) — judge with looks.md.
2. The same with `--day 2026-10-23 --looks F13.03,F13.05,E10,dom-important,E08`.
3. `--suite charts --charts deepDeltaOrder,paceEventsCheck --day 2026-10-23` (needs fix/replay-mbo-warmup for the ready MBO book).
