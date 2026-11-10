# Acceptance — chart suite (`acceptance/charts`)

October 22, 2026 · Claude Code cloud session · built on main 4adab64 · **container / synthetic fixture only: nothing here is acceptance.**

## Outcome

`node scripts/acceptance/run.mjs --suite charts` now performs the manual chart steps of docs/ACCEPTANCE.md through the desk's real UI and compares what the desk draws / holds with values re-derived from the recording files. 33 new check ids (32 tied to PROJECT rows, plus `CHARTS-RESTORE`): 22 rows that had no automated check now have one, 7 more (F07.05, F08.04, F08.05, F09.04–F09.07) get chart-suite checks beside their existing ones, and F05 lists the F09 chart checks.

| Piece | What it is |
|---|---|
| `scripts/acceptance/checks/charts.mjs` (new) | The suite (`SUITE = { name, run, printExpected }`): 20 check functions run after run.mjs's own checks on the same replay at the same target, each in its own panels to the right of run.mjs's group, each restoring what it changed; then `CHARTS-RESTORE`. `--print-expected` prints the expected values the remaining manual steps need (no browser). |
| `scripts/acceptance/lib/chart-ui.mjs` (new) | The UI driver: chart menu / submenus by label, Bar type and Style menus (Custom… prompt), chart Settings, the Studies dialog (add by type, name, Hidden, ↑ / ↓, form fields), TPO dialog (right-click TPO), drawing tools with real pointer drags / clicks, double-click drawing dialog, keyboard bar cursor (Shift+End / Shift+←), Alt-drag zoom, link chip, downloads (CSV, annotation file) and the file picker (import), native prompt / confirm answers. It reads: panel state, canvas `data-*` inspection attributes, the readout, accessible names, and the bar inspection record the hover publishes to the chart's own Inspector channel (`window.tradedesk.ctx.lastInspection`). |
| `scripts/acceptance/lib/expect-charts.mjs` (new) | Independent expected side from docs/CHART.md, docs/STUDIES.md, docs/DEFINITIONS.md: range / Renko / vol bars / P&F, countdown, SMA / EMA / WMA / RSI / Bollinger / Momentum / ROC / Donchian / Williams, VWAP + σ, Deep Delta units and ranges, first touch, box profile, swing points, Speed of Tape, TD Effort, TD Pace r / P, footprint cells (grouping, print / order size filter), diagonal imbalances and stacked runs, COT. Imports nothing from `src/` or `server/`. |
| `scripts/acceptance/run.mjs` | Minimal: one import, a `SUITES` table, the `--suite` loop after WS-POPOUT, `--print-expected <suite>`, and `matrixStatus(checks, suites)` (a suite's checks count only when that suite ran, so the default run's matrix is unchanged). Default run unchanged (48/48 PASS on the fixture before and after). |
| `scripts/acceptance/matrix.mjs` → `docs/ACCEPTANCE.md` | The new check ids (`script: 'run', suite: 'charts'`), the rows' check lists and sharpened manual steps; the doc's check table names `run.mjs --suite charts`. Regenerated. |
| Tests | `tests/acceptance-charts.test.mjs` (9): hand-worked range / Renko (multi-brick, reversal, empty brick) / vol bars / P&F, countdown, first touch, box profile, Deep Delta units, Speed of Tape, pace, footprint grouping and both filters, the STUDIES worked imbalance example, COT, swings, the DEFINITIONS F08.07 TD Effort example, RSI / EMA conventions, CSV parsing, suite registration and matrix coverage. `tests/acceptance-harness.test.mjs`: the "every check used by a row" exemption is now any `…-RESTORE` id. |

No desk behaviour changed and **no `src/` / `server/` file changed** — every value the suite needs was readable through the workspace handle, the panels' inspection attributes and the Inspector channel, so the `?acceptance=1` hook is untouched.

## Rows automated (row → check ids → the UI step)

| Row | Checks | Step performed |
|---|---|---|
| F02 | `A11Y-NAMES` | chart / DOM / Time & Sales region names (instrument, replay source, data ready); plot name; keyboard bar cursor reads the newest two bars (OHLC, volume, delta) |
| F03 | `CH-LIBPIN` | lightweight-charts pinned 5.2.0 in package.json and lock (no automatic version change) |
| F05 | `CH-FOOTPRINT` `FP-GROUP` `FP-IMBALANCE` `CH-PROFILE` `PROF-KINDS` `PROF-LEVELS` `TPO-IB` `STATS-COT` `RESET-SEGMENTS` | aggregate of the F09 chart checks |
| F06.03 | `CH-RANGE` `CH-RENKO` `CH-VOLBAR` `CH-PNF` | Bar type menu 8R / 4Rk / 8/4VB / 4x3PF → View → Fit all → Export → Visible bars as CSV (download) vs independent bars |
| F06.04 | `CH-PRECISION` | History → Tick data only and back: band, CSV sources, tape bars equal in both modes |
| F06.05 | `CH-SERIES` | Style menu line / candles / bars / body / hidden, View → colour by delta, width by volume: grid / CVD / readout identical, images differ |
| F06.06 | `CH-MARKERS` | readout state + countdown (twice, 3.2 s apart, paused), price line, prev-close text |
| F07.01 | `DRAW-TYPES` | all 14 tools with the pointer, text via its prompt; anchors, computed levels, Ctrl+Z / Ctrl+Y, ↑ / Shift+↑ / → nudges, delete all + undo |
| F07.02 | `DRAW-BOX` `DRAW-STYLE` | VP box 11:00–11:50 (rows, total, POC); drawing dialog → save style → apply to another → delete style |
| F07.03 | `DRAW-COPY` | Drawings → Copy all / Paste (same instrument), paste on NQZ6 (keep-prices confirm declined, then accepted), Export file / Import file (replace) |
| F07.04 | `CH-CROSSHAIR` | link chip → blue on two ESZ6 charts and NQZ6; hover: linked time + price / time only; Inspector for the group follows; Alt-drag zoom |
| F07.05 | `CH-HOVER` (+ `CH-TIMEBARS`) | 11:55 bar via keyboard cursor and pointer hover: inspection record and tooltip text |
| F07.06 | `CH-HTF` | Studies dialog: HTF 30 m vertical, newest 3, prior extended; HTF candle of hovered bars |
| F07.07 | `DRAW-RR` | reward / risk drawing (drag entry → stop, click target): side, ticks, ratio, first touch and its time |
| F08.01 | `STUDY-INSTANCES` | two VWAP instances (menu), rename / hide / reorder, MA moved to a lower pane, workspace file, one turned off |
| F08.02 | `STUDY-INPUTS` | MA of volume (lower pane), MA of the VWAP study's output |
| F08.03 | `STUDY-REGISTER` | seven conventional studies added in the Studies dialog vs independent formulas |
| F08.04 | `STUDY-VWAP` (+ `DOM-VWAP`) | session VWAP (menu) and anchored VWAP from 09:00 (toolbar tool, bar clicked): value and ±1σ at 11:55 |
| F08.05 | `STUDY-DEEPDELTA` (+ `CH-CVD`) | Deep Delta four size ranges, volume and aggregated-order units, newest bar |
| F08.06 / F08.07 | `STUDY-OWN` | TD Effort (effort, z, direction), TD Pace (r, P at the bar's last evaluated second), TD ORP opening range (projections null without history) |
| F08.08 | `ALERT-DRAWING` | horizontal line → Alert… (cross, re-arm 0, once, replay opt-in) → Replay panel 60× Play → fires once at the first crossing print → Pause; seek back; alert deleted |
| F08.09 | `STUDY-CONTEXT` | Swing Point 3/3, Speed of Tape 60 s, Gap Detector (unknown without a prior session) |
| F09.02 | `FP-GROUP` | chart Settings: 4-tick rows, size filter ≥ 10 by prints then orders, filter off (conservation) |
| F09.03 | `FP-IMBALANCE` | ratio 3 / min 5 / diagonal / stacked 3 over 11:00–11:50 |
| F09.04 | `PROF-KINDS` (+ `CH-PROFILE`) | VP-LAY composite in the fixed column; visible-range profile |
| F09.05 | `PROF-LEVELS` (+ `CH-PROFILE`) | developing POC / VAH / VAL at 10:00 and the newest bar |
| F09.06 | `TPO-IB` (+ `CH-TPO`) | TPO dialog RTH 30 min + IB 2 periods; Initial Balance study RTH 60 |
| F09.07 | `STATS-COT` (+ `CH-TIMEBARS`) | Settings: COT H / L, COT % H / L rows, from the first and the last print |
| F09.08 | `RESET-SEGMENTS` | Session reset → RTH split; → Custom window 09:00–11:00 (dialog): session volume / delta rows |

Times named in the documented steps (11:55, 11:00–11:50, 10:00, 09:00) are taken relative to the target (3, 58 → 8, 118 minutes before; 09:00 on the target's day), so the same checks run at any `--at`. Charts that compare with tape-only values are made "History → Tick data only" (as a saved chart's setting); the precision check exercises that menu itself.

## What stays manual, and why (each a one-line step in docs/ACCEPTANCE.md)

- **Looks** (the picture, not values): F06.03 Renko / P&F drawing, F06.05 mode appearance, F07.01 each type drawn as named, F07.06 vertical HTF / prior lines, F09.02 number formats / colours, F09.03 dominant-side highlight, F09.06 split / letters, F09.08 VWAP / CVD restart lines — screenshots are in `screens/charts-*.png`.
- **Needs live RTH:** F06.04 minute history band on a live chart; F08.06 TD Pace acceleration / slowdown / exhaustion events (intensity needs the 30-minute baseline without gaps).
- **Needs provider history the recording does not hold:** F06.06 "vs prev close" from Friday's minute history; F08.07 TD ORP projections (≥ 20 earlier sessions); F08.09 Gap Detector value; F09.04 composite of earlier sessions; F09.05 naked POC touch. `run.mjs --print-expected charts` prints the expected values from the recording when it holds the previous session.
- **Needs another contract:** F07.03 roll paste (another ES contract).
- **Needs MBO signals:** F08.02 MBO-derived input.
- **A sound:** F08.08 chime.
- **A screen reader:** F02 Narrator reading.
- **Not an end-user check:** F03 (UNRESOLVED decision).

## Container results (harness checks, NOT acceptance)

Hub from this branch on an isolated runtime (`TRADEDESK_DESK_RUNTIME=/tmp/…`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790), synthetic fixture (`make-fixture.mjs`, 12 instruments, 909,385 recorded lines, 08:20–09:30 CT), headless Chromium from `/opt/pw-browsers`.

- `run.mjs --suite charts --at "2026-10-12 09:25:00"`: **80 PASS, 1 FAIL** (`CH-RENKO`, the desk defect below); the 48 base checks unchanged; HARNESS-RESTORE and CHARTS-RESTORE PASS. Suite ≈ 3 min.
- Same at `--at "2026-10-12 09:17:30"` (5 m bar forming, countdown 2:30): **80 PASS, 1 FAIL** (`CH-RENKO`).
- `--perturb` (last ESZ6 print removed from the expected side): **26 FAIL** — of this suite A11Y-NAMES, CH-RANGE, CH-RENKO, CH-VOLBAR, CH-PNF, CH-PRECISION, CH-HOVER, STUDY-INSTANCES, STUDY-INPUTS, STUDY-VWAP, STUDY-DEEPDELTA, STUDY-CONTEXT, STUDY-OWN, FP-GROUP, PROF-KINDS, STATS-COT, RESET-SEGMENTS; checks that do not read the last print (drawing geometry, styles, crosshair, the alert's later prints) PASS as they should.
- Default run (no `--suite`) after the change: 48 PASS (unchanged).

Gates: `npm run typecheck` 0, `npm run build` 0, full `npm test` **1213 tests, 1201 pass, 12 fail** — exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).

## Desk defects found (not fixed — PM)

1. **F06.03 Renko forming brick** (`CH-RENKO`, every run): docs/CHART.md#bars — "the forming brick's close is its open until it completes" (its open is the brick level, the previous brick's close). Measured: the forming brick's open / close are its first / last traded prices (e.g. shown open 25955 close 25957 ticks, expected 25953 / 25953 = 6488.25) — in the CSV export, the readout and the drawn body (`screens/charts-ch-renko.png`). `BarBuilder` adds the first trade with `Bar.add`, which sets `open` (and `close`) to the trade's tick; only completion resets them to brick levels. Completed and empty bricks match.
2. Observation (not reproduced reliably): with three charts in one link group, when the pointer passed over the third chart on its way to the first, the third chart sometimes kept no linked time after the pointer stopped on the first (dataset `linkedTime` empty) until the pointer moved again. `CH-CROSSHAIR` now brings the pointer to the chart from outside the charts (then all three update); worth a look on the desk with real windows.

## What the suite changes and puts back

Its own panels (closed at the end of each check), drawings (deleted through the UI), one drawing style (deleted in Drawing styles…), one replay alert rule (deleted with `alert-delete`), the replay position (played forward for the alert, then sought back to the target with the desk's own seek). `CHARTS-RESTORE` checks: no suite panel left, alert rules as before, no acceptance style left, replay clock = target; HARNESS-RESTORE (run.mjs) then checks the watch list and saved replays. Left by design: the fired REPLAY alert event in the desk's alert log (`runtime/desk/alerts-log.ndjson` — an event record, kept like any fired alert) and whatever keyframes / checkpoints the desk writes for the replay seeks.

## Desk command (PowerShell, `C:\Users\doubl\Projects\TradeDesk`, desk running)

```powershell
node scripts\acceptance\run.mjs --suite charts --channel chrome --headless
node scripts\acceptance\run.mjs --print-expected charts          # expected values for the remaining manual chart steps
```

Defaults: 2026-10-12 recording (`rithmic`), target 11:58:00 CT, 12 busiest instruments, ESZ6 primary. Report: `runtime\acceptance\<date>\run-<time>\report.md` (+ `screens\charts-*.png`). Expect `CH-RENKO` FAIL until defect 1 is fixed.
