# Acceptance — chart suite, second batch (`acceptance/charts2`)

October 23, 2026 · Claude Code cloud session · built on main feedc75 · plan: [remaining rows](2026-10-22-remaining-rows-plan.md) §4 batch **B1** · **container / synthetic fixture only: nothing here is acceptance.**

## Outcome

`node scripts/acceptance/run.mjs --suite charts` now also performs every remaining chart step of batch B1 through the desk's real UI: **31 new check ids** (all of B1's rows), including pixel probes for the eight "look" rows and a **two-session replay** (previous recorded session + the target's session) for prev close, naked POC, composite, session levels, Session Marker and day bars. Expected values come from the recording files and the docs only (`scripts/acceptance/lib/expect-charts2.mjs`, imports nothing from `src/` or `server/`). Pass rules that needed writing are TradeDesk's own, in [DEFINITIONS #charts2-acceptance](../DEFINITIONS.md#charts2-acceptance) (P1 TD Pace events, P2 Deep Delta Order, P3 pixel probes, P4 two-session replay).

Container: **110 PASS, 2 FAIL** at 09:25:00 CT and **111 PASS, 1 FAIL** at 09:17:30 — every FAIL is one of the two desk defects below; HARNESS-RESTORE and CHARTS-RESTORE PASS in both. With `--perturb-charts all` **every one of the 31 new checks FAILs** (the self-test).

| Piece | What |
|---|---|
| `scripts/acceptance/checks/charts2.mjs` (new) | The 28 check functions (31 ids), the two-session replay (`twoSession`: finds the newest recorded print before the target's session, opens its own replay of the primary from that session's open to the target, closes it after its checks), the `--perturb-charts` self-test and `CHARTS2_CHECKS` (the matrix entries). |
| `scripts/acceptance/lib/expect-charts2.mjs` (new) | Independent expected side: trading dates and day / week / month bars, delta bars and overshoot, rolling VWAP and percent envelopes, Session Marker boundaries, session levels, naked POC, TD Pace per-second reading and events, Deep Delta "Order" rows from `D` / `T` lines (streamed: a desk day's MBO lines are not held in memory), MBO iceberg booking, correlation sampling, a PNG decoder, colour blend. |
| `scripts/acceptance/lib/chart-ui.mjs` | Pixel probes of the chart canvas (`pixels`, `pixelRow`), theme colours from the desk's CSS variables, a read-only spy on the desk's protocol requests (`spyRequests`: the history window's `bars` requests). |
| `scripts/acceptance/checks/charts.mjs` | Exports its helpers; `CHECK_ORDER` runs the batch after RESET-SEGMENTS and before the drawing alert; closes the two-session replay; CHARTS-RESTORE also checks it is gone. |
| `scripts/acceptance/make-fixture.mjs` | `--prev-day/--prev-from/--prev-minutes` (an earlier session) and `--extra CME:ESH7,EUREX:FDAXZ6` (another ES contract for the roll paste; a EUR market for the FX overlay). |
| `scripts/acceptance/matrix.mjs` → `docs/ACCEPTANCE.md` | The 31 checks (`...CHARTS2_CHECKS`) on their rows; manual steps rewritten (regenerated). |
| `src/desk/chart/chart.ts`, `panels/chart-panel.ts`, `panels/panel.ts`, `acceptance-hook.ts` | **Read-only hook addition only**: `Chart.studyMarks()` (the marks the library studies computed — TD Pace events), exposed as the chart panel's `studyMarks` and `__tdAcceptance.studyMarks(panelId)`. No behaviour change; no replay-engine file touched (`REPLAY_ENGINE_VERSION` unchanged). |
| `docs/DEFINITIONS.md` | P1–P4 pass rules (with validation examples the tests use). |
| `tests/acceptance-charts2.test.mjs` (new, 11 tests) | Hand-worked: trading dates / period bars, delta bars, rolling VWAP and percent envelopes, Session Marker / session levels / naked POC, the TD Pace validation example (acceleration at t, slowdown and exhaustion at t + 23), Order rows (H7's −1, fills before and within 1 s after a decrease, an increase by the size added), PATTERN.md's iceberg booking example, correlation sampling, PNG decoding through all five row filters; suite registration and the self-test guard; the fixture's earlier session and extra instruments. |

## Rows automated (row → check ids)

| Row | New checks | Step performed (through the UI) |
|---|---|---|
| F06.01 | `CH-PERIODBARS` `CH-HISTWINDOW` | Bar type 1D / 1W / 1Mo, Export CSV vs trades grouped by trading date (two-session replay: 2 day bars, 2 week bars, 1 month bar); History → Intraday history 5 days / Day-week-month 2 years: the desk's own `bars` request once per window, never repeated |
| F06.02 | `CH-DELTABARS` | NΔ bars (CSV) vs independent; hover completed bars: readout overshoot = \|Δ\| − N, no-side note (absent when every print has a side) |
| F06.03 | `LOOK-RENKO-PNF` | pixels: Renko bodies (empty bricks too) in their direction colour at brick levels; P&F X / O boxes |
| F06.05 | `LOOK-SERIES` | pixels per Chart style: candles, body only, OHLC stem without body, hidden, line; colour by delta up / down / neutral; width ∝ volume (all visible bars, ±1.5 px) |
| F06.06 | `CH-PREVCLOSE` `STUDY-SESSIONLEVELS` `CH-SESSMARK` | two-session replay: readout "vs prev close" text exact; Studies → Session levels PDH / PDL / PDC / Open / SH / SL; Session Marker boundaries; the dashed session break at the 17:00 CT open (pixels) |
| F06.07 | `CH-NAV` | drag, wheel, PageUp, End, F on one chart: its view as documented; the other chart's view and the replay clock unchanged |
| F07.01 | `DRAW-HANDLE` | select a trend line, drag one handle (only that anchor moves, onto a bar start and whole tick), drag the body (both move by the same offsets) |
| F07.03 | `DRAW-ROLLPASTE` | paste on another contract of the same product: roll question (empty = cancelled, `same`, `back` 4 ticks) — needs another contract in the replay |
| F07.04 | `CH-ZOOMESC` | Alt-drag zoom box, Escape before release: view unchanged; same box without Escape zooms |
| F07.06 | `LOOK-HTF` | HTF 30 m vertical, newest 3, prior extended: shown candles = newest three 30 m bars; separators only for those (pixels); prior O/H/L/C lines across the current period |
| F08.01 | `STUDY-RELOAD` | two named VWAP instances (one hidden, reordered) + MA in a pane; desk page reloaded: same instances, flags, settings, values |
| F08.02 | `STUDY-MBOINPUT` | MA 3 of "MBO-derived: icebergs" (offered in the Studies dialog) = SMA of iceberg contracts booked per bar (PATTERN.md#mbo; time bars end at start + period, the forming one too: STUDIES.md#chart-inputs) from the hub's published size histories (their sizes are FL-SIG-ICEBERG's) |
| F08.04 (+ inventory *Session VWAP and deviation bands*) | `STUDY-VWAP-ROLLING` | Add VWAP configuration → Rolling VWAP 30 minutes (±1/2σ) and a session VWAP with percent envelopes 0.1 / 0.25 % at the 11:55 bar |
| F08.05 | `STUDY-DD-ORDER` | Deep Delta unit Order (all / [1,5) / [5,∞)), replay played 60× from the target (Replay panel), paused, newest bar vs D / T lines; replay sought back |
| F08.06 | `STUDY-PACE-EVENTS` | TD Pace marks (acceleration ▲▼, slowdown ◇, exhaustion ✕) and per-bar I / r / P / b after the 30-min baseline (DEFINITIONS P1) |
| F09.01 | `FP-MODES` | OF-B/A, OF-ΔV, OF-VP, OF-Δ, OF-P: cells = raw prints in every mode; Bid × Ask histograms by pixels; boxes again |
| F09.02 | `LOOK-FP-FORMAT` | numbers compact / full in the hover; chosen bid / ask colours drawn (pixels) |
| F09.03 | `LOOK-FP-DOMINANT` | Highlight → dominant side: inspection per row = raw; the dominant number in its side's colour, the other plain (pixels) |
| F09.04 | `PROF-COMPOSITE2` | two-session replay: VP-LAY composite of 2 sessions POC / VAH / VAL |
| F09.05 | `PROF-NAKED` | two-session replay: the previous session's naked POC listed until the first trade at it |
| F09.06 | `LOOK-TPO-SPLIT` | TPO Periods split (10 min), blocks: one block per period along price rows (pixels); letters (screenshot) |
| F09.08 | `LOOK-RESET-LINES` | Session reset → RTH split: VWAP and the CVD histogram restart at the RTH open bar; the session break at the split (pixels) |
| F10.02 | `LOOK-BUBBLES` | Big-trade settings → Size by delta / split: bubble colours by sign and pie wedges by share (pixels; 1 s windows, manual threshold) |
| F16.04 | `JRNL-RR-SCENARIO` | reward / risk drawing → Copy selected drawing → Journal Hypothetical ▾ → Scenario from the copied drawing: fields carried over (closed, never saved) |
| F17.05 | `CH-OVERLAY-FX` | Overlay symbol mapped by FX: refused without rate / source / as-of and on one currency (reason + toast); EUR→USD 1.1 on a EUR market: label and value |
| F19.03 | `DRAW-DEFAULTSTYLE` | style from a drawing's dialog → Drawing styles… → Default for… hline; page reloaded: a new horizontal line takes it; library format / version |
| F19.06 | `CH-COPYIMAGE` | Export → Copy image: the clipboard PNG decoded = chart canvas pixels + caption strip with text |
| Correlation viewer | `CORR-CAPTIONS` | scale selector %, indexed, ratio, own, FX: caption names the anchor time, ratio factor, no comparability; FX on one currency refused |

The study-inventory rows *Session VWAP and deviation bands*, *Session levels* and *Session Marker* have no matrix row yet (batch B2 adds the inventory): their checks are `STUDY-VWAP` + `STUDY-VWAP-ROLLING`, `STUDY-SESSIONLEVELS` and `CH-SESSMARK` (placed on F08.04 / F06.06 meanwhile).

## What stays manual or SKIPs, and why

- **F06.01** live part: on a live minute-history chart the band reaches back the chosen days (a replay has no provider history; CH-HISTWINDOW checks the request).
- **F07.03** `DRAW-ROLLPASTE` SKIPs unless another contract of the primary's product is in the replay (`--keys …,CME:ESH7` with a recorded ESH7, or live).
- **F17.05** mapped-FX value needs a market in another currency (none among the desk's CME instruments): on the desk the check judges the refusals only and says so.
- **Two-session checks** SKIP when no earlier session of the primary is recorded within 6 days before the target: then re-run with `--two-at` on a day whose previous session is recorded.
- **F09.06** letters are judged by the screenshot (`screens/charts2-tpo-letters.png`); blocks by pixels.
- **F07.04** the linked line in real windows; **F19.06** optional paste into Paint on Windows.

## Container results (harness checks, NOT acceptance)

Hub from this branch on a temp runtime (`TRADEDESK_DESK_RUNTIME`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790); fixture `make-fixture.mjs --prev-day 2026-10-09 --prev-from 18:00 --prev-minutes 40 --extra CME:ESH7,EUREX:FDAXZ6` (2.07 M lines: 2026-10-12 08:20–09:30 CT and Friday 2026-10-09 12:00–13:40 CT); `--keys` the first 10 fixture instruments + ESH7 + FDAXZ6; headless Chromium from `/opt/pw-browsers`.

- `run.mjs --suite charts --at "2026-10-12 09:25:00"`: **110 PASS, 2 FAIL** (`STUDY-DD-ORDER`, `LOOK-RESET-LINES` — defects 1 and 2), 6.5 min. Two-session replay: previous session 2026-10-08 22:00 UTC (103,233 prints), open + seek 0.8–16 s.
- Same at `--at "2026-10-12 09:17:30"` (forming 5 m bar, 2:30 left): **111 PASS, 1 FAIL** (`LOOK-RESET-LINES`, defect 2). `STUDY-DD-ORDER` PASSes there: its bar (14:20) holds no in-place increase — consistent with defect 1.
- `STUDY-PACE-EVENTS`: 84 events at 09:25 (65 in its compare window at the final run) matched as (kind, direction, bar); I / r / P / b equal at every compared bar.
- `--perturb-charts all`: **all 31 new checks FAIL** (82 PASS = the other checks). The five checks changed after that run (`STUDY-MBOINPUT`, `LOOK-FP-DOMINANT`, `STUDY-DD-ORDER`, `STUDY-PACE-EVENTS`, `CH-OVERLAY-FX`) perturbed again at 09:17:30: 5 FAIL.
- Default run (no `--suite`) and the platform / flow suites: unchanged code paths (matrix only).

Gates: `npm run typecheck` 0, `npm run build` 0, `node --test tests/acceptance-charts2.test.mjs` 11/11 (the five acceptance test files 51/51), full `npm test` **1270 tests, 1258 pass, 12 fail** — exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).

## Desk defects found (not fixed — PM)

1. **F08.05 Deep Delta "Order" size ranges** (`STUDY-DD-ORDER`, every run). docs/STUDIES.md#deep-delta: "a size range filters by the order's size (added: **the size added**; pulled: the order's size before the decrease)". Measured (final run, bar 14:25 played to 14:27:44, ranges all / [1,5) / [5,∞)): shown −1997 / −10 / −1987, expected −1997 / −35 / −1962; in every run the shown values equal exactly the same sum with an in-place increase judged on the order's **new displayed size** (the bar holds such increases; at 09:17:30 the bar has none and the check PASSes). Cause: `src/core/orderfeed.mjs orderDeltaBars` filters added rows by `r[6]` (the new displayed size of a `C` increase) instead of `r[7]` (the quantity added); its own comment says "the quantity added". The all-sizes total is right. (Or Kevin changes the doc to the order's size.)
2. **F09.08 no session break at the RTH split** (`LOOK-RESET-LINES`, every run). docs/CHART.md#markers: "Session-start markers: … dashed session breaks at each reset segment"; ACCEPTANCE F09.08: "VWAP and CVD restart at the RTH split (session breaks drawn)". Measured: VWAP and CVD restart correctly at the 08:30 bar, but no line is drawn there (0 of 40 probed pixels differ from the background; the same probe sees the break at the 17:00 open: CH-SESSMARK 40 of 40). Cause: `drawSessionBreaks` draws at ETH session changes (`sessionOf`) only, not at the chart's reset segments (`segmentOf`).

## What the batch changes and puts back

Its own panels (closed), drawings (deleted), its drawing style (deleted, default with it), the two-session replay (closed; checked by CHARTS-RESTORE), the replay position after the Order check's play (sought back to the target). A page reload (STUDY-RELOAD) reloads the harness's own profile only. Left by design: what the desk keeps for replays (keyframes / checkpoints) and the Order feed's subscription, which the desk drops after 2 minutes unused. The journal scenario is closed without saving.

## Desk commands (PowerShell, `C:\Users\doubl\Projects\TradeDesk`)

The read-only hook addition is in the UI bundle: **restart the desk once after merging** so it is rebuilt (`TradeDesk.cmd stop`, then `TradeDesk.cmd`); without it STUDY-PACE-EVENTS FAILs with "the chart gave no study marks".

```powershell
node scripts\acceptance\run.mjs --suite charts --channel chrome --headless
# only if the two-session checks SKIP (no 2026-10-09 recording): a target whose previous session is recorded, e.g.
node scripts\acceptance\run.mjs --suite charts --channel chrome --headless --two-at "2026-10-13 11:58:00" --charts periodBarsCheck,twoSessionChecks,sessionMarkerCheck,closeTwoSession
```

Defaults: 2026-10-12 recording (`rithmic`), target 11:58:00 CT, 12 busiest instruments, ESZ6 primary. The charts suite now takes about 6–7 minutes more. Report: `runtime\acceptance\<date>\run-<time>\report.md` (+ `screens\charts2-*.png`). Expect `STUDY-DD-ORDER` and `LOOK-RESET-LINES` FAIL until defects 1 and 2 are fixed, and `DRAW-ROLLPASTE` SKIP unless an ESH7 recording is in `--keys`.
