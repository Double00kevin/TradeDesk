// Final-acceptance matrix (single source of docs/ACCEPTANCE.md): every Complete row of PROJECT.md outside the
// licensed-data appendix → its automated check(s) or a one-line manual step, the data it needs and its pass criteria.
//   node scripts/acceptance/matrix.mjs --write   regenerates docs/ACCEPTANCE.md from this file
// tests/acceptance-harness.test.mjs checks that every PROJECT row is here and that the document is current.

import { FLOW_CHECKS } from './checks/flow.mjs';

/** Automated checks: id → script and what it compares. Expected values never come from desk code. */
export const CHECKS = {
  'RP-CLOCK': { script: 'run', what: 'every replay market in the browser is at the seek target (store replay position clock = target)' },
  'RP-TAPE': { script: 'run', what: 'each instrument\'s browser tape (all rows: time, price, size, side) = the tape re-derived from the recording files (order-independent digest, counts, volume, buy, sell)' },
  'RP-SESSION': { script: 'run', what: 'session volume, buy, sell, trades, open, high, low, last per instrument = independent session totals (session from the 17:00 CT open)' },
  'CH-TIMEBARS': { script: 'run', what: '5-minute bars: last bar start and the statistics grid (volume, delta, trades, orders, buy, sell, no-side, delta high / low) of the visible tape bars = independent bars' },
  'CH-TICKBARS': { script: 'run', what: 'trade-count bars (500 T): volume and trades of the visible tape bars = independent bars (no trade split)' },
  'CH-VOLBARS': { script: 'run', what: 'volume bars (1,000 V): volume and trades of the visible tape bars = independent bars (crossing trade kept whole)' },
  'CH-PROFILE': { script: 'run', what: 'session volume profile column: total, POC, VAH, VAL (70 %, pairs rule, lower-price POC tie) = independent profile' },
  'CH-CVD': { script: 'run', what: 'CVD lower pane: value at the newest bar = session buy − sell' },
  'CH-FOOTPRINT': { script: 'run', what: 'footprint cells (sell / buy / no side per price) of every visible tape bar = independent cells' },
  'CH-TPO': { script: 'run', what: 'TPO column (30 min, ETH): periods, prices, TPO count, value area = independent observed-price TPO profile' },
  'DOM-BBO': { script: 'run', what: 'DOM draws the best bid / ask = the last recorded best bid / offer at the target' },
  'DOM-VWAP': { script: 'run', what: 'DOM session VWAP (when drawn) = Σ price·size ÷ Σ size of the session' },
  'TAPE-NEWEST': { script: 'run', what: 'Time & Sales drew the newest tape row; last price = the last recorded print' },
  'WS-POPOUT': { script: 'run', what: 'three panels popped out keep drawing in their own windows; returned to the main window they draw again' },
  'HARNESS-RESTORE': { script: 'run', what: 'after the run the desk\'s watch list and saved replays equal those before it (harness integrity, not a PROJECT row)' },
  'BUD-FRAME': { script: 'budgets', what: 'frame time per visible window p95 ≤ 16.7 ms, p99 ≤ 33 ms; long tasks > 200 ms ≤ 1 per 10 min (12/6/3 workload)' },
  'BUD-INPUT': { script: 'budgets', what: 'input latency (key / pointer → next painted frame, Event Timing API) p95 ≤ 50 ms, p99 ≤ 100 ms' },
  'BUD-DATALAT': { script: 'budgets', what: 'live data latency (print receive time → a completed panel draw holding it) p95 ≤ 250 ms, p99 ≤ 500 ms' },
  'BUD-BHEAP': { script: 'budgets', what: 'browser JS heap: main window ≤ 1 GB, each child ≤ 512 MB' },
  'BUD-HUB': { script: 'budgets', what: 'hub post-GC heap ≤ 2.0 GB, RSS ≤ 3 GB; no event-loop stall > 1 s' },
  'BUD-SEEK-COLD': { script: 'budgets', what: 'cold first seek, full day: ≤ 60 s to state, ≤ 90 s with browser delivery' },
  'BUD-SEEK-CKPT': { script: 'budgets', what: 'seek in a range already replayed ≤ 15 s' },
  'BUD-SEEK-KF': { script: 'budgets', what: 'keyframe seek ≤ 2 s' },
  'BUD-SEEK-FWD': { script: 'budgets', what: 'forward seek with delivery to the 12/6/3 workload (warmed) ≤ 20 s' },
  'BUD-REOPEN-EXACT': { script: 'budgets', what: 'exact reopen with its checkpoint (after a desk restart) ≤ 10 s' },
  'BUD-REOPEN-COLD': { script: 'budgets', what: 'cold reopen (no checkpoint, no keyframe; after a desk restart) ≤ 60 s to state, ≤ 90 s delivered' },
  'END-RUN': { script: 'endurance', what: '6.5 h RTH run on the 12/6/3 workload: every budget above sampled each minute; memory growth hour 1 → end (hub post-GC ≤ 10 % or ≤ 200 MB; browser ≤ 15 %)' },
  'END-LOSS': { script: 'endurance', what: 'zero recorder write failures (dropped durable trades) and zero heartbeat-lost bridge exits over the run' },
  ...FLOW_CHECKS, // run.mjs --suite flow (scripts/acceptance/checks/flow.mjs)
};

const R = 'rec 2026-10-12', L = 'live RTH', S = 'Schwab', N = 'none';
// [id, short title, data, automated checks, manual step (≤ 1 line), pass criteria]
export const ROWS = [
  ['F06.01', 'Second … monthly bars; history window', [R], ['CH-TIMEBARS'], '1D / 1W / 1Mo on ESZ6 at 11:58: day bar OHLCV = recording; history window menu changes days loaded.', 'Bars equal independent values; empty periods have no bar.'],
  ['F06.02', 'Trade-count, volume, absolute-delta bars', [R], ['CH-TICKBARS', 'CH-VOLBARS'], 'Delta bars 500: readout overshoot shown; "no side" note when sides are absent.', 'No trade split; volumes sum to the tape.'],
  ['F06.03', 'Range, Renko, Vol Bars, P&F', [R], [], 'Range 8, Renko 4, 8/4VB, 4x3PF on ESZ6: one bar of each re-derived from the recording.', 'OHLC / rows equal the rules in docs/CHART.md#bars.'],
  ['F06.04', 'Tick vs minute history precision', [R, L], [], 'Switch history precision minute ↔ tick-only; shaded band and readout source change.', 'Band and source shown; tape bars unchanged.'],
  ['F06.05', 'Series modes, delta colour, volume width', [R], [], 'Cycle line / candle / OHLC / body / hidden + colour by delta + volume width.', 'Studies identical across modes; drawn as named.'],
  ['F06.06', 'Price line, countdown, prev-close change, session markers', [R], [], 'Paused replay: countdown fixed; previous-close change vs Friday close.', 'Values equal the recording / history.'],
  ['F06.07', 'Pan, scale, fit, return-to-latest, follow', [R], ['BUD-INPUT'], 'Drag / wheel / PgUp / End / F fit on a chart; other charts unchanged.', 'Navigation local to the chart; input latency in budget.'],
  ['F07.01', 'Drawing types', [R], [], 'Draw each type once; Ctrl+Z / Ctrl+Y; keyboard nudge.', 'Anchors on bars and whole ticks; undo exact.'],
  ['F07.02', 'Box profile, drawing styles', [R], [], 'Box profile 11:00–11:50 total / POC vs recording; save and apply a style.', 'Box totals equal the recording.'],
  ['F07.03', 'Copy drawings, annotation files', [R], [], 'Copy 3 drawings ESZ6 → ESZ6 → NQZ6 (keep-prices question); export / import.', 'Identical drawings; another instrument asks first.'],
  ['F07.04', 'Crosshairs, zoom selection, detached readout', [R], [], 'Linked crosshair on two ESZ6 charts; zoom box; Inspector follows hover.', 'Linked line only on same instrument.'],
  ['F07.05', 'Hover OHLCV, study values, execution detail', [R], ['CH-TIMEBARS'], 'Hover the 11:55 bar: readout / Inspector values vs recording.', 'Hover values equal the statistics grid and recording.'],
  ['F07.06', 'HTF overlay, highlighting, extend prior values', [R], [], 'HTF 30 m vertical, newest 3, prior values extended on a wide chart.', 'HTF OHLC equal 30 m bars.'],
  ['F07.07', 'Reward / risk measurement', [R], [], 'Long R:R drawing: stop / target first-touch times vs recording.', 'Touch times equal the recording.'],
  ['F08.01', 'Study instances', [R], [], 'Add two VWAP instances, rename, hide, reorder, move to lower pane.', 'Each instance independent; saved with workspace.'],
  ['F08.02', 'Study inputs', [R], [], 'SMA on volume and on another study; MBO input on a replay chart.', 'Values follow the chosen input.'],
  ['F08.03', 'MA family and conventional studies', [R], [], 'Add 5 register studies; compare last values with the TA-Lib reference script.', 'Within the documented tolerance.'],
  ['F08.04', 'Rolling / session / anchored VWAP', [R], ['DOM-VWAP'], 'Chart session VWAP and anchored VWAP from 09:00: values at 11:55.', 'Session VWAP = Σp·v ÷ Σv.'],
  ['F08.05', 'Classic / filtered delta', [R], ['CH-CVD'], 'Deep Delta four size ranges on 5 m: last bar values vs recording.', 'Classic CVD = session delta; filtered by size.'],
  ['F08.06', 'TD Pace & Pressure', [R], [], 'Add TD Pace & Pressure; one bar re-derived per docs/DEFINITIONS.md.', 'Matches the definition\'s pass example.'],
  ['F08.07', 'TD Effort, Wall, opening-range projection', [R], [], 'TD Effort zones and TD Opening Range Projections at 11:58 vs definitions.', 'Matches definitions\' pass examples.'],
  ['F08.08', 'Study / drawing alert conditions', [R], [], 'Price-cross alert on a drawing during replay play: toast, sound, log entry.', 'Fires once at the crossing print.'],
  ['F08.09', 'Session / gap / swing / speed studies', [R], [], 'Add Gap Detector, Swing Point (TD), Speed of Tape: values at 11:58.', 'Match the register definitions.'],
  ['F09.01', 'Footprint modes and displays', [R], ['CH-FOOTPRINT'], 'Cycle bid/ask, volume, delta, delta + volume; boxes ↔ histograms.', 'Cells equal the recording in every mode.'],
  ['F09.02', 'Grouping, size filters, formats, colours', [R], [], 'Footprint 4-tick grouping and size filter ≥ 10: one bar vs recording.', 'Grouped / filtered totals equal raw; disclosed.'],
  ['F09.03', 'Imbalance / dominant highlights', [R], [], 'Ratio 3, min 5 on 11:00–11:50: marks vs independent imbalances.', 'Marks at exactly those rows.'],
  ['F09.04', 'Profile kinds and scopes', [R], ['CH-PROFILE'], 'VP-LAY composite and visible-range profiles: total / POC vs recording.', 'POC / VA per the desk definition.'],
  ['F09.05', 'POC, developing POC, VA, nodes, values', [R], ['CH-PROFILE'], 'Developing POC at 10:00 and naked POC touch time vs recording.', 'Equal to independent values.'],
  ['F09.06', 'TPO, splitting, filters, IB', [R], ['CH-TPO'], 'RTH TPO + IB 60 m: IB high / low vs recording.', 'TPO counts and VA equal; IB equal.'],
  ['F09.07', 'Bar statistics, COT', [R], ['CH-TIMEBARS'], 'Grid rows COT H / L and COT % on 3 bars vs recording.', 'Every grid value equals raw.'],
  ['F09.08', 'Overlays honour exchange time / ETH-RTH reset', [R], [], 'RTH split: session rows restart 08:30; custom window 09:00–11:00.', 'Segments start at the reset times.'],
  ['F10.01', 'Time & Sales', [R, L], ['RP-TAPE', 'TAPE-NEWEST', 'FL-TAPE-RAW', 'FL-TAPE-DETAIL', 'BUD-DATALAT'], 'Live RTH only: new ESZ6 prints appear in T&S within 1 s with BUY / SELL (replay steps are automated).', 'Rows equal the recording; metadata shown.'],
  ['F10.02', 'Bubbles modes and filters', [R], ['FL-BUBBLES-MANUAL'], 'Visual only: delta bubbles coloured by sign, split bubbles as buy / sell / no-side pies (counts automated).', 'Bubble count equals qualifying prints.'],
  ['F10.03', 'Large-trade thresholds and styling', [R], ['FL-BUBBLES-AUTO'], 'Hover a bubble of the newest minute: its threshold = bubbleAutoThreshold of flow.mjs --print-expected.', 'Threshold per docs/TAPE.md.'],
  ['F10.05', 'Tape speed, burst, filtered history', [R], ['FL-TAPE-SPEED', 'FL-TAPE-SCROLL'], 'Optional --at "2026-10-12 11:55:00": header speed / p95 = tape.speed of --print-expected; BURST when ≥ p95.', 'Speed equals prints per window from the recording.'],
  ['F11.01', 'Ladder, spread, resting sizes', [R, L], ['DOM-BBO', 'FL-DOM-SPREAD', 'BUD-DATALAT'], 'Live RTH only: DOM footer reads "book ready + MBO" and the spread line follows the live BBO.', 'Best bid / ask equal the recording.'],
  ['F11.02', 'MBP / MBO and order-size filter', [R, L], ['FL-DOM-MBP', 'FL-DOM-MBO', 'FL-DOM-MINORDER'], 'Live RTH only: with min order size 5 a changed row shows dim until its read answers, then the filtered size.', 'Level sizes equal the book source.'],
  ['F11.03', 'DOM columns', [R], ['FL-DOM-COLUMNS'], 'Resize a column by dragging its header edge; reload keeps the width (move / hide / dialog width automated).', 'Columns saved and drawn as set.'],
  ['F11.04', 'Independent DOM profiles', [R], ['FL-DOM-PROFILES'], 'Replay playing: after a reset the reset profile counts only later prints; the session profile is unchanged.', 'Each profile independent.'],
  ['F11.05', 'Instrument context', [R, L], ['RP-SESSION', 'FL-DOM-CONTEXT'], 'Live RTH with a dated settlement: context line prior close = prior settlement and date (no SP line in replay).', 'Session totals equal the recording.'],
  ['F11.06', 'Recenter, inspection, rebuild / stale', [R, L], ['FL-DOM-RECENTER'], 'Live RTH only: "stale" after 5 s without book updates; "rebuilding" from a feed gap to the next image.', 'States labelled; recenter exact.'],
  ['F12.01', 'Heatmap bands with bubbles', [R], ['FL-HEAT-BAND'], 'Look once: the top-bid band is drawn up to the target; hover shows the size FL-HEAT-BAND compared.', 'Resting size equals the book at that time.'],
  ['F12.02', 'Heatmap palette, filters, resolution', [R], ['FL-HEAT-SETTINGS'], 'Look once: sizes below 50 vanish, 2-tick rows and the chosen palette are drawn as the legend states.', 'Filtered levels hidden; legend correct.'],
  ['F12.03', 'Added / removed liquidity, pull / stack', [R], ['FL-LIQFLOW'], 'Look once: each liquidity-flow bar shows net = added − removed; hover: removed by executions ≤ removed.', 'Matches the recorded book changes.'],
  ['F12.04', 'Book speed, spread, depth, regime', [R], ['FL-HEAT-SPREAD'], 'Look once: regime strip under the plot with its readout label; book speed and spread panes drawn.', 'Spread equals ask − bid.'],
  ['F12.05', 'Historical depth on a shared clock', [R], ['RP-CLOCK', 'FL-HEAT-CLOCK'], 'Pop out both heatmaps after a seek: each window draws up to the same clock (visual).', 'Every replay market at the seek target.'],
  ['F13.01', 'Iceberg / replenishment markers', [R], ['FL-SIG-ICEBERG'], 'Click one iceberg in the MBO panel: evidence names its order id, shown peak and fills (FL-SIG-ICEBERG values).', 'Evidence labelled native / inferred.'],
  ['F13.02', 'Stop-run markers, cumulative iceberg / stop', [R], ['FL-SIG-SEEK'], 'Look once: MBO panel cumulative iceberg / stop line = FL-SIG-SEEK values before and after the seek back.', 'Totals deduplicated, retracted on seek.'],
  ['F13.03', 'TD Reload bands', [R], [], 'Add TD Reload at 11:58: one band vs DEFINITIONS example, MBP-inferred stated (no independent TD Reload yet).', 'Matches the definition.'],
  ['F13.04', 'TD Liquidity Scan', [R], [], 'Add TD Liquidity Scan at 11:58: value vs definition (no independent TD Liquidity Scan in the harness yet).', 'Matches the definition.'],
  ['F13.05', 'Absorption, wall, regime studies', [R], ['FL-SIG-ABSORPTION'], 'TD Wall on the DOM TD column at 11:58 vs DEFINITIONS (absorption itself is automated).', 'Matches the definitions.'],
  ['F13.06', 'Model version, evidence, invalidation', [R], ['FL-SIG-SEEK', 'FL-SIG-ICEBERG'], 'Click a signal in the MBO panel: model id / version, evidence and invalidation lines shown.', 'No future signal after seek back.'],
  ['F14.01', 'Chain / expiry / strike profiles', [S, L], [], 'Gamma panel QQQ→NQ: OI / volume / gamma profiles per expiry.', 'Totals equal the captured chain.'],
  ['F14.02', 'Option levels and gamma envelopes', [S, L], [], 'Zero / Major / Minor gamma levels shown with expiry filter.', 'Levels from the captured chain.'],
  ['F14.03', 'GEX profiles and heatmap', [S, L], [], 'Net / split GEX and TD GEX Heatmap after two captures.', 'Profile equals the captured chain.'],
  ['F14.04', 'TD Hedging Profile', [S, L], [], 'Gamma panel Hedging view: class at spot and crossings.', 'Per docs/DEFINITIONS.md.'],
  ['F14.05', 'Expected move', [S, L], [], 'Daily / 30 min expected move band vs IV from the chain.', 'Band = spot × IV × √t.'],
  ['F14.07', 'Option lower panes', [S, L], [], 'Call/Put Volume and Summary panes on NQ chart.', 'Values from the captured chain.'],
  ['F14.13', 'As-of options history, paired views', [S], [], 'Gamma panel as-of an earlier capture; paired QQQ / NQ view.', 'As-of uses only that capture.'],
  ['F15.01', 'Replay dates, controls, reconstruction', [R], ['RP-CLOCK', 'RP-TAPE', 'BUD-SEEK-COLD'], 'Replay panel: play 10×, pause, step, speed change.', 'State equals the recording at every position.'],
  ['F15.02', 'Synchronized multi-symbol replay', [R], ['RP-CLOCK', 'BUD-SEEK-FWD'], 'Unlinked chart inspection while 12 instruments replay.', 'All windows on one clock.'],
  ['F15.03', 'Pattern editor', [R], [], 'Build an AND / OR rule with a study and a constant; run on the replay.', 'Hits equal the rule on independent bars.'],
  ['F15.04', 'Pattern markers, alerts, statistics', [R], [], 'Save the rule, run, markers and statistics; alert from the rule.', 'Statistics equal hits re-derived.'],
  ['F15.05', 'Simulated report, comparison, journal handoff', [R], [], 'Costed report (fee, slippage) and export to journal.', 'Labelled hypothetical; numbers re-derived.'],
  ['F15.06', 'Durable checkpoints, restart, bounded loading', [R], ['BUD-SEEK-KF', 'BUD-SEEK-CKPT', 'BUD-REOPEN-EXACT', 'BUD-REOPEN-COLD', 'BUD-HUB'], 'Cancel a long seek with a newer one.', 'Seek budgets met; reopen exact.'],
  ['F16.01', 'Journal import, preview, dedup', ['user CSV'], [], 'Import Kevin\'s execution CSV twice: preview, second import adds 0.', 'Repeat import deduplicated.'],
  ['F16.02', 'Trade review, tags, screenshots, replay links', ['user CSV', R], [], 'Tag a trade, add a screenshot, open its replay link.', 'Link opens the replay at the trade.'],
  ['F16.03', 'Results, commissions, FX, drawdown', ['user CSV'], [], 'Ledger FIFO vs average; drawdown on the imported trades.', 'Totals equal hand sums.'],
  ['F16.04', 'Hypothetical scenarios, backtest import', [R], [], 'What-if from a reward / risk drawing; import a Pattern Builder report.', 'Labelled hypothetical; separate book.'],
  ['F16.05', 'Export, retention, privacy', ['user CSV'], [], 'Export journal; delete with confirmation.', 'Export complete; deletion confirmed.'],
  ['F17.01', 'Search / browse exact contracts', [L], [], 'Instrument picker: search "NQ", choose NQZ6; ambiguous text not auto-picked.', 'Exact venue / expiry shown.'],
  ['F17.02', 'Registry fields', [L], [], 'Instrument info for ZN (fractional) and 6J: tick value / multiplier.', 'Equal the exchange specification.'],
  ['F17.03', 'Capability matrix', [L, S], [], 'Diagnostics / capability column for Rithmic and Schwab instruments.', 'Disabled features give reasons.'],
  ['F17.04', 'No fixed instrument allowlist', [L], [], 'Add a non-ES/NQ product (e.g. HGZ6) to a chart and DOM.', 'Works without host changes.'],
  ['F17.05', 'Compare / overlay scales', [R, L], [], 'Overlay NQ on ES in % and mapped scales.', 'Mapping stated; values correct.'],
  ['F18.01', 'Calendars, trading dates, RTH / ETH / custom', [R], [], 'Sessions panel for 2026-10-12: segments and DST; RTH filter at 08:30.', 'Equal the checked-in calendar.'],
  ['F18.02', 'Auction, halt / price-limit context', [L], [], 'Market-state chip shows open / pre-open / halted at the right times.', 'State equals the calendar.'],
  ['F18.03', 'Rollover vs continuous series', [L], [], 'Continuous ES chart: roll marks at the roll dates; adjusted vs unadjusted.', 'Roll per the roll calendar.'],
  ['F18.04', 'Corporate actions, symbol changes', [S], [], 'Sessions panel corporate actions for a stock with a split.', 'Adjustment stated and applied.'],
  ['F18.05', 'Option exercise style, expiry, multiplier', [S], [], 'Instrument info of an SPX option: style / settlement / multiplier.', 'Equal the contract specification.'],
  ['F19.01', 'Tabs, docking, pop-outs, saved arrangement', [R], ['WS-POPOUT'], 'Save workspace, restart desk, layout and pop-outs restored.', 'Stable panel ids; pop-outs redraw.'],
  ['F19.02', 'Profile columns and lower panes', [R], ['CH-PROFILE', 'CH-CVD'], 'Resize a profile column and a pane; saved with the chart.', 'Saved sizes restored.'],
  ['F19.03', 'Versioned configuration objects', [N], [], 'Save template, style and workspace; reload each separately.', 'Each object versioned and independent.'],
  ['F19.04', 'Option preset shortcuts', [S], [], 'Click each of the 7 presets on an NQ chart; right-click settings.', 'Toggle restores settings.'],
  ['F19.05', 'Themes', [N], [], 'High Contrast theme across chart, DOM and a pop-out.', 'Applied in every window.'],
  ['F19.06', 'Screenshot / export', [R], [], 'Copy image and CSV of visible bars.', 'CSV rows equal the recording.'],
  ['F19.07', 'Runtime tools', [N], [], 'Install the sample tool and open it in a panel; remove it.', 'Runs without rebuild; removal clean.'],
  ['F19.08', 'Keyboard, focus, DPI, hidden panels, endurance', [L], ['BUD-FRAME', 'BUD-INPUT', 'BUD-DATALAT', 'BUD-BHEAP', 'BUD-HUB', 'END-RUN'], 'Ctrl+F6 cycling; move a pop-out to the second monitor and back.', 'Budgets met; focus never changes data.'],
  ['E01', 'Deep Delta (TD)', [R], ['CH-CVD', 'FL-DEEPDELTA'], 'Chart Deep Delta study, same four ranges, 1-min bars: newest bar = deepDelta60s of --print-expected.', 'Filtered deltas equal raw.'],
  ['E02', 'Footprint (TD)', [R], ['CH-FOOTPRINT', 'CH-TIMEBARS'], 'See F09.01–F09.03.', 'Cells and statistics equal raw.'],
  ['E03', 'Volume profile (TD)', [R], ['CH-PROFILE'], 'See F09.04.', 'Profile equals raw.'],
  ['E04', 'Swing profiles (TD)', [R], [], 'Session profiles "Swing legs": one leg\'s total / POC vs recording (chart study values: hover only).', 'Equal the definition.'],
  ['E05', 'Profile values without histogram', [R], [], 'Add TD Profile Values: POC / VAH / VAL labels = session.profile of flow.mjs --print-expected.', 'Same numbers as the profile.'],
  ['E06', 'Bar statistics (TD)', [R], ['CH-TIMEBARS'], 'See F09.07.', 'Grid equals raw.'],
  ['E08', 'TD Pace & Pressure', [R], [], 'See F08.06.', 'Per definition.'],
  ['E09', 'TD Effort', [R], [], 'See F08.07 (NQ, 40 Range).', 'Per definition.'],
  ['E10', 'TD Wall', [R], [], 'See F13.05.', 'Per definition (MBP-inferred stated).'],
  ['E11', 'TD Opening Range Projections', [R], [], 'See F08.07.', 'Per definition.'],
  ['E12', 'Pattern Builder', [R], [], 'See F15.03.', 'Per F15.03.'],
  ['E13', 'Auto-backtester', [R], [], 'See F15.05.', 'Per F15.05.'],
  ['E14', 'Iceberg detector (TD)', [R], ['FL-SIG-ICEBERG'], 'See F13.01.', 'Per F13.01.'],
  ['E15', 'TD Reload', [R], [], 'See F13.03.', 'Per definition.'],
  ['E16', 'TD Liquidity Scan', [R], [], 'See F13.04.', 'Per definition.'],
  ['E17', 'Absorption (TD)', [R], ['FL-SIG-ABSORPTION'], 'DOM Sig column shows A at the prices of FL-SIG-ABSORPTION within its lookback (visual).', 'Per docs/TAPE.md rule.'],
  ['E18', 'Stop Run / Stop Spotter (TD)', [R], ['FL-SIG-SWEEPS'], 'MBO panel Stop Spotter at 11:58: each entry is a stop-run sweep of FL-SIG-SWEEPS (pools per definition).', 'Per definition (proxy stated).'],
  ['E19', 'Cumulative iceberg / stop', [R], ['FL-SIG-SEEK'], 'See F13.02.', 'Per F13.02.'],
  ['E20', 'Liquidity Tracker / Regime', [R], [], 'Regime strip and Liquidity Tracker at 11:58 vs DEFINITIONS (no independent TD Regime in the harness yet).', 'Per definition.'],
  ['E21', 'Option profile', [S, L], [], 'See F14.01.', 'Per F14.01.'],
  ['E22', 'Option levels', [S, L], [], 'See F14.02.', 'Per F14.02.'],
  ['E24', 'Option envelopes', [S, L], [], 'See F14.02.', 'Per F14.02.'],
  ['E26', 'Expected move', [S, L], [], 'See F14.05.', 'Per F14.05.'],
  ['E27', 'GEX profile', [S, L], [], 'See F14.03.', 'Per F14.03.'],
  ['E28', 'TD GEX Heatmap', [S, L], [], 'See F14.03.', 'Per definition.'],
  ['E29', 'TD Hedging Profile', [S, L], [], 'See F14.04.', 'Per definition.'],
  ['E32', 'Option volume pane', [S, L], [], 'See F14.07.', 'Per F14.07.'],
  ['E33', 'Option summary (classic)', [S, L], [], 'See F14.07.', 'Per F14.07.'],
  ['F01 instrument-aware precision', 'Exact ticks / fractions', [L], ['RP-TAPE'], 'ZN and 6J prices in DOM / tape / chart axis without rounding.', 'Prices exact on the tick grid.'],
  ['F02 accessible chart identity', 'Accessible names', [N], [], 'Screen-reader names of panels name instrument and source state.', 'Names present and current.'],
  ['F03 chart-library patch evaluation', 'Engineering backlog', [N], [], 'Not an end-user check: UNRESOLVED, decided outside acceptance.', 'Recorded decision.'],
  ['F04 chart workflow', 'Chart workflow (F06–F19)', [R], ['CH-TIMEBARS'], 'Covered by F06–F19 rows.', 'All F06–F19 rows pass.'],
  ['F05 flow/options exploration', 'Flow / options (F09–F15, E rows)', [R, S], [], 'Covered by F09–F15 and E rows.', 'Those rows pass.'],
  ['Watchlist and confluence', 'Watchlist, roll warning, confluence', [L], [], 'Watchlist with 12 instruments; roll warning ≤ 8 days; Confluence Identifier.', 'Values current; warning shown.'],
  ['Scanner', 'Scanner', [L], [], 'Scanner sort by volume; contract / capability columns.', 'Sorted values equal stats.'],
  ['Correlation viewer', 'Correlation viewer', [R], [], 'Correlation of ES / NQ over 30 min, scale selector.', 'Coefficient equals independent calculation.'],
  ['Runtime tool installation', 'Runtime tools', [N], [], 'See F19.07.', 'Per F19.07.'],
  ['Read-only diagnostics', 'Diagnostics', [L], [], 'Diagnostics panel: sources, workspace file, panel health; copy report.', 'Report matches state.'],
  ['Manual prep and session review', 'Prep / review', ['user files'], [], 'Open the local prep / review output for the last session.', 'No fabricated facts.'],
  ['Preserved history and provenance', 'Preserved data, provenance', [R], [], 'Replay panel coverage / recovery lines for a damaged segment, if any.', 'Drops counted and shown.'],
  ['Full trading-day coverage', 'Overnight and extended hours', [L], [], 'Overnight session recorded and replayed from 17:00 CT.', 'No gap in coverage.'],
  ['Durable history and shared events', 'Durable history', [R, L], ['BUD-REOPEN-EXACT', 'END-LOSS'], 'Kill-free restart: replay reopens exactly.', 'Zero dropped durable trades.'],
  ['One provider owner and controlled transition', 'Provider ownership', [L], ['END-LOSS'], 'R|Trader Pro stays connected through a desk stop / start.', 'Zero heartbeat-lost exits.'],
  ['Backup and recovery', 'Backup and recovery', [N], [], 'Not exercised by the harness: bounded preservation evidence only.', 'Recorded scope.'],
];

export function rowsTable() {
  return ROWS.map(([id, title, data, checks, manual, pass]) => ({ id, title, data, checks, manual, pass }));
}

/** docs/ACCEPTANCE.md text. */
export function acceptanceDoc() {
  const out = [];
  out.push('# Final acceptance matrix');
  out.push('');
  out.push('Generated from `scripts/acceptance/matrix.mjs` (`node scripts/acceptance/matrix.mjs --write`); edit that file, not this one. Every Complete row of [PROJECT](../PROJECT.md#full-feature-checklist) outside the [licensed-data appendix](../PROJECT.md#appendix--requires-licensed-data-outside-complete) — F06.01–F19.08, the E records and the additional retained capabilities — with its automated check(s) and/or one manual step, the data it needs and how it passes. Budgets: [DEFINITIONS](DEFINITIONS.md#budgets). Commands: [RUNBOOK](../RUNBOOK.md#final-acceptance).');
  out.push('');
  out.push('**Results produced in the container or from the synthetic fixture are harness checks, never acceptance.** Acceptance is a run on Kevin\'s desk against the 2026-10-12 recording, a live RTH session and Schwab, each report labelled `desk`.');
  out.push('');
  out.push('Data: *rec 2026-10-12* = replay of the 12-instrument recording (default target 11:58:00 CT); *live RTH* = live Rithmic 08:30–15:00 CT with recording on; *Schwab* = TradeDesk\'s own Schwab connection (stocks / ETFs, chains); *user CSV / files* = Kevin\'s own files; *none* = no market data.');
  out.push('');
  out.push('## Automated checks');
  out.push('');
  out.push('| Check | Script | What is compared (expected side from `scripts/acceptance/lib/recording.mjs` + `expect.mjs`, never desk code) |');
  out.push('|---|---|---|');
  for (const [id, c] of Object.entries(CHECKS)) out.push('| `' + id + '` | ' + c.script + '.mjs' + (c.suite ? ' --suite ' + c.suite : '') + ' | ' + c.what + ' |');
  out.push('');
  out.push('## Matrix');
  out.push('');
  out.push('| Row | Target | Data | Automated | Manual step | Pass |');
  out.push('|---|---|---|---|---|---|');
  for (const r of rowsTable()) out.push('| ' + r.id + ' | ' + r.title + ' | ' + r.data.join(', ') + ' | ' + (r.checks.length ? r.checks.map(c => '`' + c + '`').join(' ') : '—') + ' | ' + r.manual + ' | ' + r.pass + ' |');
  out.push('');
  out.push('A row passes when every automated check listed PASSes on a `desk` run and its manual step passes on the desk; SKIP (data or panel not present) is not a pass. A budget miss is a defect for the acceptance wave, not a reason to change the budget (DEFINITIONS).');
  out.push('');
  return out.join('\n');
}

if (process.argv[1]?.endsWith('matrix.mjs') && process.argv.includes('--write')) {
  const { writeFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { join, dirname } = await import('node:path');
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  await writeFile(join(repo, 'docs', 'ACCEPTANCE.md'), acceptanceDoc());
  console.log('docs/ACCEPTANCE.md written (' + ROWS.length + ' rows)');
}
