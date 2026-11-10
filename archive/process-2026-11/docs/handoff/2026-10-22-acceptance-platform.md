# Acceptance batch `acceptance/platform` — automated platform rows (F14–F19, F01/F02, register rows)

October 22, 2026 · Claude Code cloud session · built on main 4adab64 · **container / synthetic-fixture results only: harness checks, never acceptance.**

## Outcome

A new suite, `node scripts/acceptance/run.mjs --suite platform`, performs the manual steps of the platform rows through the desk's own UI (New / Options / Window menus, the Replay, Journal, Pattern Builder, Scanner, Correlation, Sessions, Diagnostics and tool panels, chart menus and settings, dialogs, file inputs, keys, mouse drags) on a replay of the recording opened from the Replay panel, and compares what the desk draws or holds with values the harness re-derives itself from the recording files and the documented rules. A second suite, `--suite platform-live`, covers the steps that need a live session (read-only on the provider side). `--print-expected platform` prints the exact expected values of the steps that stay manual.

| Piece | What it is |
|---|---|
| `scripts/acceptance/checks/platform.mjs` (new) | 38 checks (32 platform, 6 platform-live), UI helpers, the independent re-derivations (calendar / roll / third-Friday rules, CME equity session and market state, treasury and decimal price text, volume text, correlation sampling, overlay anchor, coverage from the files, the Pattern Builder rule and docs/BACKTEST.md's simulated order, journal worked example A, the probe tool), its own restore and report. Imports nothing from `src/` or `server/` (a test checks this). |
| `scripts/acceptance/run.mjs` | One import + a `SUITES` table + 2 lines in `main()`: `--suite <name>` (or `--print-expected <name>`) hands over to the suite; without `--suite` the default run is unchanged. |
| `scripts/acceptance/matrix.mjs` | 38 check ids (scripts `platform`, `platform-live`), the rows below list them, sharpened one-line manual steps; the Script column prints `run.mjs --suite <name>` for suites. `docs/ACCEPTANCE.md` regenerated. |
| `tests/acceptance-platform.test.mjs` (new, 8 tests) | The harness's own rules against the documents' hand-worked values (docs/BACKTEST.md example: 5 filled, value 105.00, net 1.68 ticks; JOURNAL example A; roll dates; DST; 32nds; correlation; the pattern rule's warm-up / forming bar / exit-pending), matrix entries, no `src/` / `server/` imports. |

No desk source changed (no `src/desk/**` hook addition was needed: everything is read from the UI, the existing `?acceptance=1` hook, the workspace's own `serialize()`, downloads, the clipboard and the desk's request API).

## Rows automated (row → check ids)

| Row | Checks (suite) | What is compared |
|---|---|---|
| F15.01 | `PL-REPLAY-CONTROLS` | Replay panel: open the 12 instruments for the day, Go to (target − 5 min), +10 s, Next 5-min bar, speed 10×, play, pause → the primary's tape digest = recording at each clock; speed ratio ≤ 10 |
| F15.02 | `PL-REPLAY-SYNC` | after play / pause: one replay clock, every instrument's tape = recording there; an Unlinked chart from a Replay row panned / zoomed moves nothing else |
| F15.03 / E12 | `PL-PATTERN-RULE` | editor: AND[ close > SMA(close, 20), OR[ volume > V, trades > T ] ] built with its selects / inputs and saved; saved tree = built |
| F15.04 / E12 | `PL-PATTERN-STATS` | Run (5 m, long, exit 3, every bar) → Export report (JSON): every hit, count, total, win rate, complete bars, exit-pending = the harness's evaluation; chart hit markers = hit count |
| F15.05 / E13 | `PL-PATTERN-COSTS` | costs qty 2, fee 2.10 / side, slip 1, touch: per-hit status, filled, net ticks, fees, value and totals = docs/BACKTEST.md's simulated order on the recording's bars |
| F15.06 | `PL-SEEK-SUPERSEDE` | Go to 02:00 UTC then at once Go to the target: ends exactly at the newer target, tape = recording |
| F16.01 | `PL-JOURNAL-IMPORT` | harness CSV (worked example A + an NQZ6 round trip), R\|Trader Pro preset, imported twice: 6 fills / 0 problems, then 0 new / 6 already there |
| F16.02 | `PL-JOURNAL-REVIEW` | tags, note, PNG screenshot saved; Replay opens Rithmic NQZ6 from entry − 2 min to exit + 2 min |
| F16.03 | `PL-JOURNAL-LEDGER` | FIFO / average: realized 200.00, day nets 989.50 / −802.10 vs 789.50 / −602.10, day drawdown 802.10 vs 602.10, net 187.40 |
| F16.04 | `PL-JOURNAL-HYPO` | scenario 6500 / 6490 / 6530, fee 2.10: R:R 3.00, net 2.97, risk 504.20, reward 1,495.80, break-even 25.2 %; hypothetical, fills unchanged; the Pattern Builder report imported as a hypothetical book |
| F16.05 | `PL-JOURNAL-EXPORT` | trades CSV (nets 187.40, 198.00, tags) and JSON export; wrong confirmation word keeps the review, DELETE removes it; Delete everything empties the journal |
| F17.01 | `PL-PICKER`, `PLL-SEARCH` | "NQ" is a product and is never auto-picked; "NQZ6" exact; browse lists NQZ6 last trade 2026-12-18; live: listed contracts include NQZ6 expiry 2026-12-18 |
| F17.02 | `PL-REGISTRY` | ZNZ6 / 6JZ6 / ESZ6 details: tick, tick value, point value, currency = CME specifications (harness table); ZN 32nds notation |
| F17.03 | `PLL-CAPS` | live capability matrix names its source; every feature not enabled gives its reason |
| F17.04 | `PLL-ADD` | COMEX HGZ6 on a chart (picker) and a DOM: data arrives, DOM draws; removed at restore |
| F17.05 | `PL-OVERLAY` | Overlay symbol NQ on the ES 5 m chart, % change: anchor bar, factor, latest % changes = the harness's bars / prints |
| F18.01 | `PL-SESSIONS` | Sessions panel: trade date, session 17:00 → 16:00 CT, RTH 08:30–15:00, clock, CME Globex preset segments |
| F18.02 | `PL-MARKET-STATE`, `PLL-MARKET-STATE` | Sessions panel, Session stats and the status-bar chip = CME equity schedule at the replay clock; live chips at the moment |
| F18.03 | `PL-ROLLS` | roll calendar (default 8 calendar days; 5 business days): expiry and roll → next for three quarters |
| F19.01 | `PL-WORKSPACE` (+ `WS-POPOUT`) | chart + popped-out DOM + tape: Save workspace as…, reload, Open workspace…: same ids / kinds / markets, pop-out reopened, sizes restored, version 3 |
| F19.02 | `PL-PANES` | profile column and CVD pane dragged by their edges: width +40 px, height +50 px ÷ chart height, saved |
| F19.03 | `PL-CONFIG-OBJECTS` | chart template library `{ format tradedesk.templates, version, items }`, merge onto a new chart; named theme active after reload; workspace file version 3 |
| F19.04 | `PL-PRESETS` | P1–P7 on fresh charts: on changes its part, off restores the chart's settings; a template slot in toggle mode applies and restores |
| F19.05 | `PL-THEME` | High Contrast: main window, a popped-out DOM (--chartBg / --text / --panelBg) and the chart canvas background |
| F19.06 | `PL-EXPORT` | Visible bars as CSV = harness 5 m bars field by field; Save image width = canvas; Copy image → PNG on the clipboard |
| F19.07, Runtime tool installation | `PL-TOOL` | probe tool installed from Manage tools (trusted), run in a tool panel (quote last = recording's last print), removed → "not installed" |
| F19.08 | `PL-KEYS` (+ budgets) | Ctrl+F6 ×2, Ctrl+Shift+F6 follow the workspace order; no data change |
| F01 | `PL-PRECISION`, `PL-REGISTRY` | ZN / 6J (a small second replay when not among the 12): Session stats Last and every DOM price cell = 32nds / decimal text of the recorded price; tick / point value = specs |
| F02 | `PL-A11Y` | each Session stats panel's accessible name = title — KEY, replay group, data ready |
| Watchlist and confluence | `PLL-WATCHLIST` | live rows: Last and Volume (rounded text and the exact status figure) = today's recording at the moment read (± 3 s); days to expiry and the ≤ 8-day roll warning |
| Scanner | `PL-SCANNER`, `PLL-SCANNER` | replay instruments sorted by Volume: values and order = session volumes from the recording; live: sorted, volumes = recording, contract expiry, data codes |
| Correlation viewer | `PL-CORRELATION` | ρ (2 decimals) and n, 30 min / 1 min / log / forward-fill, fed by the Scanner's ⇄ = harness sampling and Pearson |
| Read-only diagnostics | `PL-DIAGNOSTICS` | a row per panel, file version 3, server link, sources; Copy report JSON = the same panels |
| Preserved history and provenance | `PL-COVERAGE` | Replay panel coverage notes (start / end, ≥ 2 min quiet, hours not recorded, damaged, GAP) = the harness's reading of the files |
| Full trading-day coverage | `PL-DAY-COVERAGE` | a replay of the target's session: notes = files, and the files cover 17:00 → 16:00 CT without gaps |

## Rows left manual (and why)

- **F14.01–F14.07, F14.13, F18.04, F18.05** — need Schwab chains / daily bars / option contracts (the platform-live suite reads no Schwab data). Each manual step now names the exact comparison (capture sums, the expected-move formula, the AAPL 2020-08-31 4:1 split, SPX option terms); `--print-expected platform` prints the formulas and dates.
- **Remaining manual parts of automated rows** (one line each in the matrix): a desk restart between Save and Open workspace (F19.01; the harness reloads the page instead), the alert from a saved pattern rule on a live market (F15.04: replays refuse alerts), Kevin's own journal CSV (F16.01–F16.05: the harness never imports into a non-empty journal), drawing-style save (F19.03), Schwab-drawn presets (F19.04), looking at High Contrast / the pasted image / a second monitor (F19.05, F19.06, F19.08), Narrator (F02), the Confluence Identifier look (watchlist row), FX overlay mapping (F17.05), a holiday chip (F18.02), the continuous ES chart's roll marks (F18.03, needs live daily history: 2026-09-10 and 2026-12-10).
- **Durable history and shared events, One provider owner and controlled transition, Backup and recovery, Manual prep and session review, F03–F05** — unchanged (desk restart / provider ownership / user files / decisions; budgets and endurance cover the first two).

## Restore (HARNESS-RESTORE)

Besides `Changes` (watch list, saved replays, its own layout), the suite snapshots the journal, named workspaces, alert rules, pattern rules, runtime tools and the desk settings before the run and compares them after. It removes: every replay it opened (the trade replay and session replay included), instruments it added (also those the server no longer lists as markets), the named workspace file it saved (`<desk runtime>/desk/workspaces/td-acceptance-*.json`; the desk has no delete route), the probe tool (Remove through the desk, then `runtime/tool-store/td-acceptance-probe` and `runtime/tools/td-acceptance-probe`, which the desk keeps by design), its pattern rule (the panel's Delete), and — only when the journal was empty before the run — the journal with the desk's confirmed "delete everything". With a non-empty journal the five journal checks are SKIP (stated), so Kevin's journal is never touched. Themes, templates, presets and the replay time zone live in the harness's own browser profile, deleted at the end.

## Container results (harness checks, not acceptance)

Hub from this branch on a temp runtime (`TRADEDESK_DESK_RUNTIME=<scratch>/rt2`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790), headless Chromium from `/opt/pw-browsers`, synthetic fixture `make-fixture.mjs --minutes 150` (12 instruments, 2026-10-12 13:20–15:50 UTC, 1.23 M lines; target `--at "2026-10-12 10:30:00"`, so the 5-minute bars give the pattern rule a warm-up). For the journal's replay link the fixture's NQZ6 folder was copied under `rithmic/` (simulated recordings are never offered for real fills).

- `--suite platform` (12 instruments): **31 PASS, 2 FAIL** (32 checks + HARNESS-RESTORE PASS). Replay opened from the Replay panel in 1.1 s, first seek 4.7 s.
  - `PL-DAY-COVERAGE` FAIL — correct for the fixture: it starts 13:20 UTC, not at the 17:00 CT open (panel notes = files: consistent).
  - `PL-PRESETS` FAIL — desk defect D1 below.
  - Examples: scanner volumes NQZ6 239.9K … ZBZ6 in order; ρ ES×NQ 0.57 (n 29); overlay anchor 12:20 UTC factor 0.266850; pattern 4 hits, total +2 ticks, 4 costed fills, value −183.60 USD, fees 33.60; journal FIFO / average figures exactly example A; CSV export 23 tape bars equal field by field; Workspace save → reload → open: 16 panels, pop-out back, sizes 130 px / 0.2178.
- `--suite platform-live --live-source sim --live-keys CME:ESZ6,CME:NQZ6` (simulator as the "live" source): **7 PASS** (watchlist exact volume 1,541,873 within the recording's 1,540,866–1,542,756 window; scanner; listed contracts NQZ6 expiry 2026-12-18; capability reasons; HGZ6 added and removed; market-state chip).
- **Deliberate failures**: `--perturb all` (each check's expected value changed by its own hook; refused with `--label desk`) → 31 of the 32 platform checks FAIL and HARNESS-RESTORE still PASSes; the one that passed, PL-SCANNER, had a +1 perturbation hidden by the column's rounding — it now perturbs by 10 %, and a re-run of `--perturb all --only PL-REPLAY-CONTROLS,PL-SCANNER,PL-JOURNAL-LEDGER,PL-PATTERN-COSTS,PL-EXPORT` FAILs all four that ran with their inputs (PL-PATTERN-COSTS SKIPs without PL-PATTERN-STATS's report).
- Gates: `npm run -s typecheck` 0, `npm run -s build` 0, full `npm test` **1212 tests, 1200 pass, 12 fail** — exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); the 8 new tests in `tests/acceptance-platform.test.mjs` and the 13 of `tests/acceptance-harness.test.mjs` (matrix current) pass.

## Desk defects found (not fixed here — for the PM)

- **D1 — F19.04 option presets do not restore the chart's gamma settings.** Row F19.04, step: a fresh chart (gamma off), click P1 (C/P Σ), click P1 again. Expected (DEFINITIONS / OPTIONS §presets, "Toggle restores settings"): the chart's settings as before. Measured: `gex.walls: false` is left behind (also `em`, `zeroGamma`, `envelopes` written as false) by P1, P2, P3 and P4; before, `walls` was absent (= call/put levels shown when gamma is on), so the next "Show gamma levels" no longer shows the call/put levels. P5–P7 restore exactly. Cause: `gexFlag().toggle` (src/desk/chart/study-defs.ts) sets `walls = false` when turning a non-walls group on from gamma off and never restores it on off; P2 turns `walls` off rather than back to absent.

Observations (not judged as defects):
- O1 — Session stats "Tick / point value" prints 6J's tick as `5e-7` (JavaScript number text); instrument details show `0.0000005`. PL-PRECISION compares the number.
- O2 — Deleting one journal import leaves the journal's `file` / `importedAt` ("latest <file>" in the panel header) at the deleted import's name; that is why the harness only uses an empty journal and deletes everything.
- O3 — After play / pause, a replay market with no message in the played interval keeps its store position (`replayAt`) at its last message; its state is the same, so PL-REPLAY-SYNC compares tapes at the replay clock and reports positions.
- O4 — The runtime tool store keeps every version forever by design; the harness deletes its own probe's folders.

## Exact desk commands (PowerShell, `C:\Users\doubl\Projects\TradeDesk`, desk started with `TradeDesk.cmd`)

```powershell
node scripts\acceptance\run.mjs --suite platform --channel chrome --headless      # replay 2026-10-12 11:58:00 CT, 12 busiest, ESZ6 primary
node scripts\acceptance\run.mjs --suite platform-live --channel chrome            # during RTH (read-only provider side; adds and removes COMEX:HGZ6)
node scripts\acceptance\run.mjs --print-expected platform                          # expected values of the manual steps
```

Options: `--only PL-…,PL-…` (a subset), `--keys` / `--primary` / `--at` as run.mjs, `--desk-runtime` (default: the parent of `--store`), `--tool-runtime` (default `<repo>\runtime`), `--add-instrument EXCH:SYM` (platform-live), `--perturb all|ID,…` (container self-test only). Reports: `runtime\acceptance\<date>\platform-<time>\report.md` (+ `report.json`). Notes for the desk run: the journal checks run only if Kevin's journal is empty (else SKIP); PL-DAY-COVERAGE reads the 2026-10-11 17:00 CT → 10-12 16:00 CT session and fails if the recording does not cover it (a true finding then); PL-PRECISION opens a small second replay of ZN / 6J if they are not among the 12; `PLL-ADD` leaves a few minutes of HGZ6 in the recording (the desk records every subscribed instrument); number parsing assumes the browser's en-US formatting.
