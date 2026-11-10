# Remaining rows to Complete — plan for the final batches (main 48bef16, October 22, 2026 evening)

Read-only review of PROJECT.md, docs/ACCEPTANCE.md (matrix.mjs output), docs/DEFINITIONS.md, STATUS.md (first bullets), docs/handoff/2026-10-22-*.md and the code. Nothing in the repo was changed.

## Totals

Every row of PROJECT outside the licensed-data appendix that is not BUILT, plus every BUILT row that is not yet accepted on the desk (manual step open, a check failing or not yet run, or no matrix row at all).

| Class | Rows | Meaning |
|---|---|---|
| **A** code gap | **26** | verified in code; all non-BUILT |
| **B** acceptance only (script can do it) | **134** | 36 non-BUILT + 98 BUILT |
| **C** needs live RTH or Schwab | **31** | 4 non-BUILT + 27 BUILT |
| **D** needs Kevin | **8** | 2 non-BUILT + 6 BUILT |
| **E** done, PROJECT state/note stale | **7** | non-BUILT rows only |
| Accepted on the desk, no work left | 14 | BUILT, every check PASS, no manual step (PROJECT notes still say "desk check pending") |
| BLOCKED appendix (not counted) | 18 | 7 features (F10.04, F14.06, F14.08–F14.12) + 11 E (E07, E23, E25, E30, E31, E34–E39) |

Scope covered: 88 feature rows + 28 E records + 16 additional capabilities (the 132-row matrix) + 104 study-inventory rows (31 conventional, 13 context, 20 flow, 15 DOM catalog, 9 additional named; 39 of them BUILT). Non-BUILT in Complete: 75 (14 F PARTIAL, 2 E PARTIAL, 9 additional PARTIAL + F03 UNRESOLVED, 49 inventory PARTIAL).

Today's desk results used as evidence (STATUS, handoff 2026-10-22-desk-acceptance-fixes): run.mjs base 48/48; `--suite charts,flow` 105/105; `--suite platform` 27 PASS + the 5 journal checks PASS on an isolated runtime on the PC, PL-DAY-COVERAGE FAIL (2026-10-12 recording misses 07:00–16:12); seeks 4/4 PASS, reopen exact/cold PASS, keyframe seek in the first minutes after a start FAIL (4.1–4.9 s vs 2 s); live 12/6/3 after PR #36: frame/input/heap PASS, main-window long tasks, data latency p95 855 ms and 2 hub stalls ~1.25 s FAIL. Not yet run on the desk: `--suite platform-live`, `endurance.mjs` (END-RUN, END-LOSS; scheduled October 23 08:30 CT).

## Findings the PM should know first

1. **Matrix gap:** docs/ACCEPTANCE.md (matrix.mjs) covers only the 132 F/E/additional rows. The 104 study-inventory rows (conventional, context, flow, DOM catalog, additional named) have no matrix row and no pass rule, so none of them can be "accepted" today. Batch B2 adds them.
2. **Harness defect:** `scripts/acceptance/checks/platform.mjs:581` prints the F14.05 expected move with √(1/365) and √(1/17520), and the matrix manual step repeats it, but the code (`src/core/gex.mjs:427` `EM_HORIZONS`) and docs/OPTIONS.md §13 use 1/252 and 30/390/252. A desk check against the printed formula would fail a correct desk. Fix in batch B4.
3. **Stale PROJECT notes:** Sweep says server grouping is "still time + side", but `server/desk/signals.mjs:146` groups by aggressor order id when supplied and FL-SIG-SWEEPS passed on the desk. F08.05's own scope is complete (the remaining Pattern Builder "Order" item is tracked on F15.03). Several BUILT rows say "desk check pending" although their checks passed today (list below).
4. **A rows that also need data or live time after the code:** F14.05/E26 calibration needs weeks of TradeDesk's own chain captures (scheduled every minute only since PR #19); F06.04 tick history needs a live Rithmic check of how far back `replayTrades` goes.

## 1. Rows not BUILT (75)

### Features (14)
| Row | Class | What remains (evidence) |
|---|---|---|
| F06.04 | A | No tick history before the session: `service.mjs subscribe()` back-fills `trades` only from `market.sessionStart`; the bridge's `replayTrades` takes any start/end (Worker.cs:356). CH-PRECISION PASS. |
| F08.05 | B | Order unit is in chart and DOM (`DEEPDELTA_UNIT_OPTIONS`, DOM `ddUnit`); STUDY-DEEPDELTA/FL-DEEPDELTA test only volume/aggregated-order units. Extend them to Order; then state BUILT. |
| F08.08 | A | Study alerts refuse register studies (`REGISTER_STUDIES`), runtime study modules (`RUNTIME_STUDIES`) and MBO-input studies (`alert-rules.ts:60`): pattern `STUDIES` (pattern.mjs:86–90) holds only STUDYLIB/OWN/OWN_FLOW. Manual chime → D. |
| F08.09 | A | C7 gap rule missing in `auctionGaps`, `confluence`, Volume Swing (`ownstudies.mjs`; only effort/div/FVG/gap/shift call `spansGap`); bump `OWN_STUDIES_VERSION`. |
| F14.05 | A | No empirical calibration of the expected move (docs/OPTIONS.md §13 "a later item"); needs a definition (coverage of realised moves vs bands from own captures) and code; result data-gated. |
| F15.03 | A | `pattern.mjs:320` refuses Deep Delta "Order"; register and runtime-module studies are not Pattern inputs. PL-PATTERN-RULE PASS. |
| F15.06 | A | Keyframe seek in the first minutes after a start 4.1–4.9 s (≤ 2 s): decode slices wait behind start-up work. Other seek/reopen budgets PASS. |
| F17.02 | A | Band (variable) ticks not used by range/Renko/vol/P&F box sizes (`synthbars.mjs`, `countbars.mjs` have no band handling), price axis, spread pane, chart Regime (`nearDepth` gets no bands from the chart). DOM spread already uses `bandTickCount`. PL-REGISTRY PASS. |
| F17.03 | A | DOM shows no disabled-feature reasons (`dom-panel.ts` has no `featureState`; chart has it, chart.ts:851). Live field confirmation → C (PLL-CAPS). |
| F17.04 | A | Alerts, journal and markets accept only `rithmic|sim|schwab` (alerts.mjs:136, journal-store.mjs:262, service.mjs:129); adapter-source replays not restored. |
| F18.01 | A | Calendar table data: no EUREX group; times marked unconfirmed need sources. PL-SESSIONS PASS. |
| F18.02 | A | Auction-print exclusion missing in the chart's built-in `vwap` overlay and DOM columns (residuals-final limits; no auction code in dom-panel.ts). Price limits: not supplied by the feed. |
| F18.05 | C | Code states "not converted, no zone assumed" when Rithmic gives a time without zone (contract-policy.mjs:75); a live Rithmic futures-option reference read decides whether a zone is supplied; matrix step is a Schwab SPX option. |
| F19.08 | A | Live budgets FAIL after PR #36: main-window long tasks (2 in 6 min), data latency p95 855 ms, hub stalls ~1.25 s after a restart (hub-side; browser 88 % idle). Endurance → C; second-monitor/DPI → D. |

### E records (2)
| Row | Class | What remains |
|---|---|---|
| E12 | A | Same as F15.03. |
| E26 | A | Same as F14.05. |

### Additional retained capabilities (10)
| Row | Class | What remains |
|---|---|---|
| F01 instrument-aware precision | A | Same band-tick work as F17.02 (bar sizes, axis, spread pane). PL-PRECISION PASS. |
| F03 chart-library patch | D | Kevin's decision on lightweight-charts 5.2.0 → 5.2.1 (CH-LIBPIN pins 5.2.0). |
| F04 chart workflow | E | Umbrella row with no own target ("expanded into F06–F19"); state should read "follows F06–F19". |
| F05 flow/options exploration | E | Umbrella row ("resides in F09–F15 and E01–E39"); same. |
| Watchlist and confluence | A | No confluence in the watchlist/scanner (`grep confluence src/desk/panels` empty); needs a short TradeDesk definition (e.g. nearest Confluence Identifier band per row) and a column. PLL-WATCHLIST → C. |
| Preserved history and provenance | A | Needs a definition then code: per-day provenance manifest (segment SHA-256, writer/engine version, git commit), correction lineage view. Read-identity hashes exist only inside checkpoints (recorder.mjs:546). PL-COVERAGE PASS. |
| Full trading-day coverage | C | PL-DAY-COVERAGE needs a fully recorded session (17:00 → 16:00 CT, no ≥ 2 min gap). Hardening: a hung hub is not restarted (launcher-supervision handoff) — put in batch 4. |
| Durable history and shared events | C | END-LOSS over the endurance run; BUD-REOPEN-EXACT PASS. As-of corrections untestable (no provider sends corrections). |
| One provider owner and controlled transition | D | Disconnect check is Kevin's call; R\|Trader Pro reconnect after a supervised restart on Windows; Schwab code 12 live. END-LOSS → C. |
| Backup and recovery | A | No backup/restore exists (RUNBOOK, scripts: none for desk state). Build `TradeDesk.cmd backup|restore` (journal + originals, workspaces, rules, tools, settings, calendar/corporate tables, recording index); target folder → D. |

### Study inventory (49)
| Row | Class | What remains |
|---|---|---|
| Conventional: Aroon Osc, Aroon Up/Down, ADR Target, ADX, ATR, Awesome Osc, Bollinger, Chaikin A/D, CCI, Donchian, Ichimoku, Keltner, KST, Linear Regression, MACD, Momentum, Moving Average, Parabolic SAR, Pivot Points, Price Movement Levels, ROC, Regression Channel, RSI, Std Dev, Stochastic, Super Trend, Super Trend Diff, Tillson T3, William%R, Zig Zag (30) | B | Code complete (F08.03 BUILT: variants, settings with units, PR #19). STUDY-REGISTER (desk PASS) checks only 7 defaults (SMA, RSI, Bollinger, Donchian, W%R, Momentum, ROC). New check over all 31 names and their variants. |
| Auction Gap Tracker | A | C7 gap rule (`auctionGaps` has no gaps argument). |
| Confluence Identifier | A | C7 gap rule (`confluence`). |
| Session Marker | B | Built (`sessmark`, calendar-aware); new check: boundaries/labels vs exchange calendar. |
| Volume Swing | A | C7 gap rule. |
| Dynamic POC | A | Not a rule/alert input (`dpoc` is chart-only in study-defs.ts; not in pattern `STUDIES`). |
| Volume (flow) | A | Plain `volume` pane with no settings (types.ts:14, chart.ts:2245); needs a TradeDesk definition (side colouring, no-side part, average, units) and settings. |
| Overlay Symbol | A | Values from the overlay's tape only; earlier bars of multi-day charts stay empty (`overlay-symbol.ts alignCloses`). Use history bars. |
| DOM Important Levels | A | No DOM variant (no "important" in dom-panel.ts/domstudies.mjs); reuse `tdimportant`. |
| DOM Volume Profile | E | Up to four independent session/RTH/own-reset profiles (F11.04 BUILT); FL-DOM-PROFILES PASS on the desk. |
| DOM Volume | A | Same Volume definition, DOM column settings. |
| DOM VWAP + Envelopes | B | Built (session/RTH/week/month/anchored/rolling, envelopes; dom-panel.ts:236); DOM-VWAP checks session only. |
| Session VWAP and deviation bands | B | Rolling/anchored/percent built (`vwapx`, vwap.mjs percent envelopes); STUDY-VWAP covers session + anchored; add rolling and percent. |
| Imbalance and stacked imbalance | E | F09.03 BUILT; FP-IMBALANCE PASS. |
| Unfinished Auction Tracker | B | Built (`uatracker`, `lib:tdunfinished`); new check vs independent rule. |
| Higher timeframe overlay | E | F07.06 BUILT; CH-HTF PASS (screenshot look stays on F07.06). |
| Session levels | B | Built (calendar v2); new check on a replay holding the previous session. |
| Visible range volume profile | E | PROF-KINDS (visible range) PASS. |
| Sweep | E | Server groups by aggressor id (signals.mjs:146); FL-SIG-SWEEPS PASS; held-out linkage is data. |
| Implied volatility and Black-76 gamma | C | Schwab live: LEVELONE_OPTIONS IV units and `schwab-fop` Black-76 values; CME options entitlement → D. |

## 2. BUILT rows not yet accepted (131)

Features (65; their automated checks all PASS on the desk unless noted):
| Row | Class | Open step |
|---|---|---|
| F06.01 | B | 1D/1W/1Mo bar OHLCV vs recording; history window menu. |
| F06.02 | B | Delta bars: overshoot readout, "no side" note. |
| F06.03 | B | Review screens/charts-ch-*.png (empty Renko bricks, P&F columns). |
| F06.05 | B | Review screens/charts-series-*.png. |
| F06.06 | B | Prev-close on a replay holding the previous session. |
| F06.07 | B | Drag/wheel/PgUp/End/F on one chart, others unchanged (new CH-NAV). |
| F07.01 | B | Handle drag moves one anchor; screenshot review. |
| F07.03 | B | Paste ESZ6 drawings onto another ES contract (needs a recorded or live ESH7). |
| F07.04 | B | Escape cancels a zoom box. |
| F07.06 | B | Review screens/charts-htf.png. |
| F08.01 | B | Desk page reload keeps instances. |
| F08.02 | B | SMA of "MBO-derived: icebergs" on the replay. |
| F08.04 | B | Rolling VWAP 30 min at 11:55. |
| F08.06 | B | Acceleration/slowdown/exhaustion marks vs DEFINITIONS on the replay (11:58 has the 30-min baseline). |
| F08.07 | C | TD ORP with ≥ 20 sessions of minute history (live Rithmic history). |
| F09.01 | B | Mode cycle and boxes ↔ histograms. |
| F09.02 | B | Compact/full numbers and colours (screenshot). |
| F09.03 | B | Dominant-side highlight. |
| F09.04 | B | Composite of earlier sessions (two-session replay). |
| F09.05 | B | Naked POC of the prior session vs --print-expected (two-session replay). |
| F09.06 | B | TPO split layout, letters/blocks (screenshot). |
| F09.08 | B | VWAP/CVD restart at the RTH split (screenshot). |
| F10.01 | C | Live prints in T&S within 1 s; BUD-DATALAT FAIL (batch 4). |
| F10.02 | B | Delta/split bubble colours (screenshot). |
| F10.03 | B | Bubble hover threshold = --print-expected. |
| F10.05 | B | Header speed/p95 at 11:55. |
| F11.01 | C | Live footer "book ready + MBO", spread follows BBO. |
| F11.02 | C | Live min-order dim row then filtered size. |
| F11.03 | B | Header-edge drag resize kept after reload. |
| F11.04 | B | Reset while playing counts only later prints. |
| F11.05 | C | Live dated settlement in the context line. |
| F11.06 | C | Live stale after 5 s; rebuilding from a feed gap. |
| F12.01–F12.04 | B (4) | "Look once" items (band, legend, liquidity net, regime strip) — scriptable pixel/hover checks. |
| F12.05 | B | Two popped-out heatmaps at one clock. |
| F13.01 | B | Click an iceberg: evidence names order id/peak/fills. |
| F13.02 | B | MBO panel cumulative line before/after seek. |
| F13.03 | B | New check: TD Reload band vs DEFINITIONS (no automated check). |
| F13.04 | B | New check: TD Liquidity Scan vs DEFINITIONS. |
| F13.05 | B | TD Wall on the DOM TD column vs DEFINITIONS. |
| F13.06 | B | Click a signal: model id/version, evidence, invalidation. |
| F14.01, F14.02, F14.03, F14.04, F14.07 | C (5) | Schwab during RTH (latest capture). |
| F14.13 | B | As-of an earlier stored capture (no live session needed). |
| F15.01 | B | 10× play pacing (scriptable clock cadence). |
| F15.04 | C | Saved rule alert on a live market at the bar close. |
| F16.01, F16.02, F16.03, F16.05 | D (4) | Kevin's own execution CSV (import, tag/screenshot/replay on his trade, totals vs his statement, export; never delete). |
| F16.04 | B | Copied reward/risk drawing → scenario. |
| F17.01 | C | PLL-SEARCH (platform-live not run). |
| F17.05 | B | FX overlay refused until rate/source/as-of. |
| F18.03 | C | Continuous ES daily (live history) roll marks 2026-09-10 / 12-10. |
| F18.04 | C | Schwab daily bars: AAPL 2020-08-31 4:1 split. |
| F19.01 | B | Desk restart between Save and Open workspace; pop-out window size across refreshes. |
| F19.03 | B | Saved drawing style used by a new drawing after reload. |
| F19.04 | C | Presets with Schwab chain parts on NQ. |
| F19.05 | D | High Contrast legibility on Kevin's monitors. |
| F19.06 | B | Decode the copied PNG: caption strip present. |

E records (24): B (15) — E01 (chart Deep Delta 1-min vs --print-expected), E02/E03 (see F09 rows), E04 (swing-leg profile, new check), E05 (TD Profile Values, new check), E08 (F08.06), E09 (Effort NQ 40-range), E10 (F13.05), E14 (F13.01), E15 (F13.03), E16 (F13.04), E17 (DOM Sig column at absorption prices), E18 (Stop Spotter entries = FL-SIG-SWEEPS stop runs), E19 (F13.02), E20 (Regime/Tracker vs DEFINITIONS, new check). C (9) — E11 (20 sessions minute history), E21, E22, E24, E27, E28, E29, E32, E33 (Schwab).

Additional (4): F02 D (Narrator); Scanner C (PLL-SCANNER); Correlation viewer B (scale captions); Manual prep and session review B (Prep/Review panel levels from the loaded tape).

Study inventory BUILT (38): B (37) — Inverse Cyber Cycle; Absolute Levels, Divergence, FVG, Gap Detector, Important Levels, Session Imbalance, Shift Candle, Swing Point (TD version unchecked), Volume/Delta Sprint; Bar POC, Delta % Highlight, Delta Bar, Delta Cumulative Candlestick, Delta Cumulative Histogram, Imbalance Rejector, Imbalance Tracker, Ratio Highlight, Speed of Tape (TD per-bar), Speed of Tape Instant, Stop Spotter, Unfinished Auction, Market Statistics, On Candle Stats, Overlay Chart, Annotations Overlay, Text on Chart; DOM Absorption, Big Trades, Book Speed, Cumulative Iceberg/Stop, CVD, Delta Bar, POC Dynamic, Session Imbalance, Spread Bid/Ask, Volume Swing. C (1) — Net GEX (Schwab).

Accepted on the desk, nothing left (14): F07.02, F07.05, F07.07, F08.03, F09.07, F15.02, F15.05, F19.02, F19.07, E06, E13, Runtime tool installation, Read-only diagnostics, DOM Stop Run. PROJECT notes for these still say "desk check pending".

## 3. Build batches (class A, 26 rows)

| # | Branch | Rows | Files | Build | Test |
|---|---|---|---|---|---|
| 1 | `feat/rules-inputs-final` | F15.03, E12, F08.08, Dynamic POC, F17.04 | src/core/pattern.mjs, rule-inputs.mjs, studylib.mjs, src/desk/alert-rules.ts, chart/study-defs.ts, server/desk/alerts.mjs, journal-store.mjs, service.mjs, adapters.mjs, replay.mjs | Deep Delta Order in Pattern Builder (drop the refusal at pattern.mjs:320, read the per-order feed like the chart); REGISTER_STUDIES and RUNTIME_STUDIES in pattern `STUDIES`; study alerts on register, module and MBO-input studies; `dpoc` as a library/rule output; accept any registered adapter source in alerts/journal/markets; restore adapter-source replays | Hand values: rule output = chart study output per bar; Order = deepdelta Order calc; refusals gone; adapter (simulator reference) alert fires; extend PL-PATTERN-RULE |
| 2 | `feat/chart-studies-final` | F08.09, Auction Gap, Confluence, Volume Swing, Overlay Symbol, Volume (flow + DOM), F06.04, F18.02, Watchlist and confluence | src/core/ownstudies.mjs (+ `OWN_STUDIES_VERSION` 3), src/desk/chart/overlay-symbol.ts, core/overlay.mjs, chart.ts, chart-panel.ts, types.ts, study-defs.ts, server/desk/service.mjs (history request), dom-panel.ts, scanner-panels.ts, docs/DEFINITIONS.md | C7 in the three studies; overlay from history bars; Volume definition + chart pane and DOM column settings; tick history for N earlier sessions through `replayTrades` with a stated limit; auction exclusion in built-in VWAP and DOM columns; confluence column in watchlist/scanner (definition first) | C7 gap case per DEFINITIONS example; overlay multi-day equals bars; volume units; auction exclusion conserves volume; simulator tick history; container charts suite |
| 3 | `feat/dom-reference-final` | F17.02, F01, F17.03, DOM Important Levels, F18.01 | src/core/synthbars.mjs, countbars.mjs, reference.mjs, instrument.mjs, regime.mjs, src/desk/chart/chart.ts/scale.ts, dom.ts, panels/dom-panel.ts, core/domstudies.mjs, server/desk/exchange-calendar.mjs, calendar tables | Band ticks in box sizes, axis, spread pane, chart Regime; DOM disabled-feature reasons; DOM Important Levels column from `tdimportant`; EUREX calendar group and sourced times for unconfirmed entries | Variable-tick instrument fixtures (prices exact); DOM reason text per missing capability; DOM levels = chart study; calendar boundary tests (DST, holidays); PL-REGISTRY/PL-PRECISION |
| 4 | `perf/start-and-live-budgets` | F15.06, F19.08 (+ hung-hub watchdog for Full trading-day coverage) | server/desk/turns.mjs, replay-worker.mjs, keyframes.mjs, hub-metrics.mjs, stall-watch.mjs, recovery.mjs (start-up scan), service.mjs snapshot path, src/desk/main.ts/frame.ts, launcher supervisor | Keyframe decode ahead of start-up work; remove hub stalls > 1 s after a restart; cut main-window long tasks and print-to-draw latency (data latency p95 ≤ 250 ms); supervisor restarts a hub that stops answering its heartbeat | Container budgets.mjs 12/6/3 and seeks right after start; then desk re-measure (C) and the endurance run |
| 5 | `feat/platform-final` | Backup and recovery, Preserved history and provenance, F14.05, E26 | new scripts/desk/backup.mjs + TradeDesk.cmd verbs, server/desk/recorder.mjs (manifest), docs/DEFINITIONS.md, src/core/gex.mjs, panels/gamma-panel.ts | Backup/restore of desk state to a chosen folder (verify by restore into a scratch runtime, hashes equal); per-day provenance manifest and lineage view (definition first); expected-move calibration report from own captures (definition first; "insufficient sessions" until enough data) | Restore round trip byte-equal; manifest hashes = files; calibration hand example |

F18.05 (C) may add a small zone conversion after the live reference read; give it to batch 3 if the read shows a zone.

## 4. Acceptance-check batches (class B, 134 rows)

| # | Branch / suite | Covers |
|---|---|---|
| B1 | `acceptance/charts2` (`--suite charts`) | F06.01, F06.02, F06.06, F06.07, F07.01, F07.03, F07.04, F08.01, F08.02, F08.04, F08.05 (Order unit), F08.06, F09.01, F09.04, F09.05, F17.05, F16.04, F19.03, F19.06, Correlation captions, Session VWAP rolling/percent, Session levels, Session Marker; screenshot review or pixel probes for F06.03, F06.05, F07.06, F09.02, F09.03, F09.06, F09.08, F10.02. Two-session replay for prev-close / naked POC / composite / session levels. |
| B2 | `acceptance/studies` (new suite) + matrix.mjs | Add the 104 inventory rows to matrix.mjs and ACCEPTANCE.md; one check over all 31 conventional names and variants; register studies (`lib:td*`), ICC, own flow/book studies E04, E05, E08–E10, E20, F13.03, F13.04, F13.05, E18, E09 NQ 40-range — each vs DEFINITIONS from the recording. |
| B3 | `acceptance/flow2` (`--suite flow`) | F10.03, F10.05, F11.03, F11.04, F12.01–F12.05, F13.01, F13.02, F13.06, E01, E17, E14, E19, DOM catalog strips/columns (Absorption, Big Trades, Book Speed, Cumulative Iceberg/Stop, CVD, Delta Bar, POC Dynamic, Session Imbalance, Spread, Volume Swing), DOM VWAP + Envelopes periods. |
| B4 | `acceptance/platform2` (`--suite platform`) | F15.01 pacing, F19.01 desk restart + pop-out window sizes (needs restart permission), F14.13 as-of from stored captures, Manual prep/review; fix the F14.05 expected-move formula in platform.mjs:581 and the matrix step (1/252, not 1/365). |

## 5. Needs live market hours (C, 31 rows) — checklist

Live RTH (Rithmic, recording on):
- [ ] `run.mjs --suite platform-live` (never run on the desk): F17.01, F17.03 fields, F17.04 add, Scanner, Watchlist, F18.02 chips.
- [ ] Live T&S/DOM steps: F10.01, F11.01, F11.02, F11.05, F11.06.
- [ ] F15.04 saved-rule alert on a live market at bar close.
- [ ] F18.03 continuous ES daily roll marks; F08.07/E11 TD ORP with ≥ 20 sessions of minute history.
- [ ] F18.05 Rithmic futures-option reference read (zone/style supplied?).
- [ ] Endurance 6.5 h October 23 08:30 CT: END-RUN, END-LOSS (F19.08, Durable history, One provider).
- [ ] Re-measure live 12/6/3 budgets and keyframe-after-start after batch 4.
- [ ] Full trading-day coverage: PL-DAY-COVERAGE on the first unbroken 17:00 → 16:00 CT recording (October 23 if the desk records without a gap from October 22 17:00).
- [ ] F06.04 tick-history depth check after batch 2.

Schwab during market hours:
- [ ] F14.01, F14.02, F14.03, F14.04, F14.07; E21, E22, E24, E27, E28, E29, E32, E33; Net GEX.
- [ ] Implied volatility and Black-76 gamma (IV units, futures-option values).
- [ ] F18.04 AAPL split adjustment; F18.05 SPX option terms; F19.04 presets with chain parts; PLL-CAPS Schwab row.

## 6. Needs Kevin (D, 8 rows) — checklist

- [ ] F16.01, F16.02, F16.03, F16.05: his own execution CSV (import, review one trade, totals vs his statement, export; no deletion).
- [ ] F08.08: hear the alert chime once (row itself is A).
- [ ] F02: Narrator reads chart bars and panel names.
- [ ] F19.05: High Contrast legible on his monitors; F19.08: pop-out to the second monitor and back, DPI change.
- [ ] F03: decide lightweight-charts 5.2.0 → 5.2.1 (or keep 5.2.0 and close the row).
- [ ] One provider owner: the Disconnect check and an R\|Trader Pro reconnect after a supervised restart.
- [ ] Backup target folder for batch 5; CME options entitlement question for futures-option gamma.
- [ ] Catalog closeout (PROJECT scope conflict 3): approve the mapping of the 14 desktop / 19 Web DeepGamma variants to records (Claude drafts).

## 7. PROJECT state updates only (E, 7 rows)

F04, F05 (umbrella rows: "follows F06–F19 / F09–F15, E"), DOM Volume Profile (F11.04, FL-DOM-PROFILES), Imbalance and stacked imbalance (FP-IMBALANCE), Higher timeframe overlay (CH-HTF), Visible range volume profile (PROF-KINDS), Sweep (signals.mjs:146, FL-SIG-SWEEPS). Also mark the 14 accepted rows above as accepted on the desk October 22.
