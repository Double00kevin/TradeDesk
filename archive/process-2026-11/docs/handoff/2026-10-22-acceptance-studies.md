# Acceptance — study inventory suite (`acceptance/studies`, plan batch B2)

October 23, 2026 · Claude Code cloud session · built on main feedc75 · **container / synthetic fixture only: nothing here is acceptance.**

## Outcome

`node scripts/acceptance/run.mjs --suite studies` adds every study of PROJECT's complete study inventory that has values through the chart's real Studies dialog on run.mjs's replay at the target, walks the newest bars with the keyboard bar cursor and compares every output on every walked bar with values re-derived from the recording files. The 88 inventory rows are now matrix rows of docs/ACCEPTANCE.md ("Study inventory") with pass rules; 12 register rows (E04, E05, E08, E09, E10, E15, E16, E18, E20, F13.03, F13.04, F13.05) get the suite's checks and sharper manual steps. No desk behaviour changed: **no `src/` or `server/` file changed** (no replay-engine change, no hook change — the existing read-only `heatTimes` was enough).

| Piece | What it is |
|---|---|
| `scripts/acceptance/checks/studies.mjs` (new) | The suite, registered in run.mjs's `SUITES` (`studies: studiesSuite`). Four groups (`--studies conventional,session,context,book`): **conventional** (31 names, 74 instances: defaults and the documented variants, one-minute chart); **session** (its own replay of the primary from the newest earlier recorded day: Pivot Points ×4 methods + week / month, ADR, PML prior close, Gap Detector ETH / RTH / minimum, Auction Gap Tracker, Important Levels, prior Profile Values); **context** (Swing Point, FVG, Gap Detector, Divergence, Volume Swing, Session Imbalance, Shift Candle, Absolute Levels, Confluence, the 14 register studies, Dynamic POC, Speed of Tape, TD Pace, Sprint); **book** (E04 swing legs, E18 Stop Spotter, Liquidity Scan, Liquidity Tracker, TD Wall and TD Reload thresholds from the rebuilt book at the page's own heat columns, E09 TD Effort on NQ 40-tick range bars). Then `STUDIES-RESTORE`. `--print-expected studies` prints the newest-bar conventional values and the TD Pace / Sprint values at the target. `--perturb-studies <ids|all>` is the self-test. |
| `scripts/acceptance/lib/expect-studies.mjs` (new) | Independent expected side (imports nothing from `src/` / `server/`): SMA / EMA / WMA / Wilder, the eight MA types, all 31 conventional studies and their variants, context studies, TradeDesk's own context studies, the register studies (R1–R6 value area, ties, nodes), per-second tape studies (Pace, Sprint), book samples (Scan, Tracker depth, Wall and Reload thresholds). |
| `scripts/acceptance/study-matrix.mjs` (new) | `STUDY_CHECKS` (70 ids), the 88 `STUDY_ROWS` and `STUDY_ROW_CHECKS` (checks added to existing register rows). matrix.mjs merges them in one import, one spread and one block (other batches' rows untouched); docs/ACCEPTANCE.md regenerated (220 rows: the 132 of before + 88 in a new "Study inventory" section). |
| docs/DEFINITIONS.md | New section [B2 pass rules](../DEFINITIONS.md#b2-study-acceptance) (TradeDesk's own): compared bars, tolerance 1e-7 relative (chained EMAs 1e-6 from bar 150; Scan 1e-6 after 200 samples), start-ups left open (PSAR, Zig Zag), the earlier-session replay, and the readings of every detail the definitions leave open (stated, so results reproduce). |
| Tests | `tests/acceptance-studies.test.mjs` (16): hand-worked examples — EMA / Wilder / SMA nulls, RSI / CCI / regression / Aroon / momentum by hand, pivot formulas, the ICC two-line rule (α 0.07 = single line), and the DEFINITIONS validation examples of E04 / Volume Swing, Swing Point, Session Imbalance, Shift Candle, FVG, Gap Detector, Ratio Highlight, Bar POC, Delta / CVD, Imbalance Tracker, Unfinished Auction, Market Statistics, Overlay Chart, Absolute Levels, Profile Values, Important Levels, Auction Gap, Liquidity Scan, Wall threshold, TD Pace (r 48, b 20, I 2.4, P 0.6889), Sprint, Stop Spotter (380 vs p95 250), Divergence; plus suite / matrix wiring. `tests/acceptance-harness.test.mjs`: the matrix test also finds the 88 inventory rows in PROJECT and requires each in the matrix. |

**Count:** the plan's "104 inventory rows" adds to 88 (31 + 13 + 20 + 15 + 9); PROJECT's five inventory sections hold 88 rows. The 28 register rows (E01–E39) were already matrix rows.

## Rows automated (row → checks)

Conventional (31, one check each, defaults + variants): Aroon Oscillator `ST-AROONOSC` · Aroon Up/Down `ST-AROON` · ADR Target `ST-ADR` (two-session) · ADX `ST-ADX` · ATR `ST-ATR` · Awesome Oscillator `ST-AO` · Bollinger `ST-BOLLINGER` · Chaikin `ST-CHAIKIN` · CCI `ST-CCI` · Donchian `ST-DONCHIAN` · Ichimoku `ST-ICHIMOKU` · Inverse Cyber Cycle `ST-ICYCLE` (single and two-line) · Keltner `ST-KELTNER` · KST `ST-KST` · Linear Regression `ST-LINREG` · MACD `ST-MACD` · Momentum `ST-MOMENTUM` · Moving Average `ST-MA` (8 types, offset, hl2 / volume / trades inputs) · Parabolic SAR `ST-PSAR` · Pivot Points `ST-PIVOTS` (two-session) · Price Movement Levels `ST-PML` · ROC `ST-ROC` · Regression Channel `ST-REGCHANNEL` · RSI `ST-RSI` (3 smoothings, delta input) · Standard Deviation `ST-STDEV` · Stochastic `ST-STOCHASTIC` · Super Trend `ST-SUPERTREND` · Super Trend Difference `ST-STDIFF` · Tillson T3 `ST-T3` · William%R `ST-WILLIAMS` · Zig Zag `ST-ZIGZAG` (ticks, percent, ATR).

Context: Absolute Levels `ST-ABSOLUTE` · Auction Gap Tracker `ST-AGAP` · Confluence Identifier `ST-CONFLUENCE` (tape sources; gamma member manual) · Divergence `ST-DIVERGENCE` (library + TradeDesk) · FVG `ST-FVG` · Gap Detector `ST-GAPS` · Important Levels `ST-IMPORTANT` · Session Imbalance `ST-SESSIMB` · Shift Candle `ST-SHIFT` · Swing Point `ST-SWING` · Volume Swing `ST-VOLSWING` · Volume/Delta Sprint `ST-SPRINT`.

Flow: Bar POC `ST-BARPOC` · Dynamic POC `ST-DPOC` (+ `PROF-LEVELS`) · Delta % `ST-DELTAPCT` · Delta Bar, Delta Cumulative Candlestick / Histogram `ST-CVD` (+ `CH-CVD`) · Imbalance Rejector `ST-IMBREJ` · Imbalance Tracker `ST-IMBTRACK` · Ratio Highlight `ST-RATIO` · Speed of Tape `ST-SPEED` · Speed of Tape (Instant) `ST-SPEEDI` (+ `FL-TAPE-SPEED`) · Stop Spotter `ST-E18` (+ `FL-SIG-SWEEPS`) · Unfinished Auction `ST-UNFINISHED` · Market Statistics `ST-MSTATS` · On Candle Stats `ST-CANDLESTATS` · Overlay Chart `ST-OVERLAY` · Annotations Overlay `ST-NOTES` · Text on Chart `ST-TEXT`.

DOM catalog and named rows: each points at the chart check of the same definition (`ST-CVD`, `ST-DPOC`, `ST-SESSIMB`, `ST-VOLSWING`, `ST-IMPORTANT`, `ST-UNFINISHED`, `ST-IMBTRACK`, `ST-OVERLAY`) or the existing flow / chart check (`FL-SIG-ABSORPTION`, `FL-BUBBLES-MANUAL`, `FL-HEAT-SPREAD`, `FL-SIG-SEEK`, `CH-CVD`, `FL-DOM-PROFILES`, `FL-DOM-SPREAD`, `FL-SIG-SWEEPS`, `DOM-VWAP`, `STUDY-VWAP`, `FP-IMBALANCE`, `CH-HTF`, `PROF-KINDS`); the DOM column / strip step is batch B3 (`acceptance/flow2`).

Register rows: E04 `ST-E04` · E05 `ST-E05` (current and prior) · E08 `ST-E08` (r, P, b, I per bar) · E09 `ST-E09` · E10 / F13.05 `ST-E10` (thresholds) · E15 / F13.03 `ST-RELOAD` (auto threshold) · E16 / F13.04 `ST-SCAN` · E18 `ST-E18` · E20 `ST-E20` (Tracker depth and d).

## Left manual, and why (one-line steps in docs/ACCEPTANCE.md)

- **No values to read** (lines / marks only): Session Marker (lines; batch B1 `acceptance/charts2` checks it), the looks of Delta % marks, On Candle Stats text, Annotations / Text placement, E04 leg notes.
- **Event states not re-derived** (state machines with many branches): TD Pace acceleration / slowdown / exhaustion marks (E08 — the values that drive them are automated), TD Wall held / broken / pulled and active walls (E10 — thresholds automated), TD Reload bands (F13.03 — threshold automated), TD Regime class sequence (E20 — Tracker automated), Stop Spotter follow-through outcome.
- **Needs Schwab / live:** Confluence's gamma members, Net GEX, Implied volatility and Black-76 gamma.
- **Code not there yet (class A in the plan):** DOM Important Levels, Volume settings (DOM and chart), Overlay Symbol over earlier days, Dynamic POC as a rule input.

## Container results (harness checks, NOT acceptance)

Hubs from this branch on isolated runtimes (`TRADEDESK_DESK_RUNTIME`, `TRADEDESK_DESK_AUTOCONNECT=0`, ports 8790 / 8791), headless Chromium from `/opt/pw-browsers`, synthetic fixtures (`make-fixture.mjs`, 12 instruments).

- Fixture A (2026-10-12 08:20–09:30 CT, plus 2026-10-09 for the earlier session), target 09:25: `run.mjs --suite studies` — **115 PASS, 1 SKIP**: `ST-T3` SKIP (its pass rule compares from bar 150; the fixture has 125 one-minute bars); STUDIES-RESTORE and HARNESS-RESTORE PASS; the 48 base checks unchanged. Suite ≈ 2.5 min.
- Fixture B (07:20–10:10 CT, 225 one-minute bars, plus 2026-10-09; `flow-fixture.mjs` sweeps injected for the last run), target 10:05: **116 / 116 PASS** (48 base + 68 suite, T3 / TEMA / DEMA compared, Stop Spotter p95 compared). ≈ 3 min.
- Self-test `--perturb-studies all` on B: **66 of 67 checks FAIL** as they must; the one that did not, `ST-E18`, compared only nulls (the simulator's books hold no 3-price sweep). With `flow-fixture.mjs` sweeps injected (8) and a variant using the percentile from 1 sweep: `ST-E18` PASS clean, FAIL perturbed (p95 shown 18 vs perturbed 19.018).
- Event studies that stayed at 0 / null on the synthetic data (so only their absence was checked here): bar-to-bar gaps, Shift Candle signals, Imbalance Tracker zones, Unfinished highs / lows, Stop Spotter runs. Their logic is covered by the DEFINITIONS examples in the unit tests; the desk recording will exercise them.
- Gates: `npm run typecheck` 0, `npm run build` 0, full `npm test` **1275 tests, 1263 pass, 12 fail** — exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).

## Merge notes for the PM

- matrix.mjs: one import, one spread in `CHECKS`, one block after `ROWS` and the doc's matrix loop split in two; `STUDY_ROW_CHECKS` (study-matrix.mjs) **replaces the manual step and pass text** of E04, E05, E08, E09, E10, E15, E16, E18, E20, F13.03, F13.04, F13.05 at load time — if another batch rewrites one of those rows' manual step, merge its text into study-matrix.mjs. run.mjs: one import and `studies` in `SUITES`. tests/acceptance-harness.test.mjs: the matrix test also requires the 88 inventory rows. Regenerate docs/ACCEPTANCE.md after merging (`node scripts/acceptance/matrix.mjs --write`).
- PROJECT row states unchanged (the PM decides from the desk run).

## Desk defects found

None in the container: every value the suite reads equals its re-derivation. Observations for the PM (not pass-rule failures):
1. The Studies dialog shows the own-definition studies' settings by their keys (`length`, `zMin`, `share`, `basis`, `minTicks`, `tolerance`, `reversal`, `ddMin` …) — only the conventional register was given worded labels (DEFINITIONS F08.03). Cosmetic.
2. The bar inspection record's `unit` field reads "none" for every library study, also for price outputs (the values themselves are in price units, as documented). Cosmetic.

## Desk commands (PowerShell, `C:\Users\doubl\Projects\TradeDesk`, desk running)

```powershell
node scripts\acceptance\run.mjs --suite studies --channel chrome --headless
node scripts\acceptance\run.mjs --suite studies --studies conventional,context --channel chrome --headless   # a part only
node scripts\acceptance\run.mjs --print-expected studies                                                     # newest-bar values, TD Pace / Sprint at 11:58
```

Defaults: 2026-10-12 recording (`rithmic`), target 11:58:00 CT, 12 busiest instruments, ESZ6 primary; the session group replays ESZ6 from the newest earlier recorded day before the 2026-10-11 17:00 CT open (SKIP when none). Report: `runtime\acceptance\<date>\run-<time>\report.md` (+ `screens\studies-context.png`). Expected run time on the desk: a few minutes plus the earlier-session replay's seek.
