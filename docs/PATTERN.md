# Pattern Builder rules — inputs, confirmation, windows and alerts (step 7b)

Rows: PROJECT F15.03, F15.04, E12, the step-3 inputs (F09.01–F09.03, F09.07) and F08.02's MBO-derived inputs. Written before the code (October 22, 2026, branch `feat/pattern-step7b`). TradeDesk's own rules; no vendor equivalence is claimed. Code: `src/core/pattern.mjs` (rule tree, validation, evaluation), `src/core/rule-inputs.mjs` (the inputs below), `src/core/barcalc.mjs` (footprint cells and bar statistics shared with the chart), `src/core/countbars.mjs` (tick / volume / range / delta bars for server alerts); backtest `src/desk/backtest.ts`; alerts `server/desk/alerts.mjs`. Simulated costs and the export format stay in [BACKTEST](BACKTEST.md); the study library in [STUDIES](STUDIES.md).

General rules (unchanged, every input below follows them): a rule is evaluated on **completed bars** only; the value at bar *k* uses data known by the end of bar *k* and never anything of bar *k* + 1; **unknown is null, never 0** (arithmetic and comparisons with null give null, AND/OR are three-valued, a bar matches only when the rule is exactly true); every input has a warm-up; a bar holding a trade whose correction could not be applied makes the rule unknown to its session end. The rule format stays version 1: the new parts are additions, so every earlier saved rule reads the same.

<a id="confirmation"></a>
## 1. Confirmed and provisional values (DEFINITIONS C4)

A value at a completed bar never changes later (every input is computed causally). Some outputs nevertheless describe an object that is **not yet confirmed** — a candidate swing, a developing leg, a session that is still trading, a cluster with a developing member. These are *provisional*. **A rule reads only confirmed values unless its author picks provisional ones** (`prov: true` on that study part; the editor's checkbox "use provisional values — may change or disappear").

| Study (id) | Output | Provisional |
|---|---|---|
| Zig Zag (`zigzag`) | `extreme` (current leg extreme) | always |
| Swing Point (`swing`), TD Swing Point (`tdswing`) | `provHigh`, `provLow` | always |
| Volume Swing (`volswing`) | `leg` | always |
| TD Volume Swing (`tdvolswing`) | `legVolume`, `legDelta` | always |
| TD Session Imbalance (`tdsessimb`) | every output | always (developing through the session, DEFINITIONS) |
| TD Confluence (`tdconfluence`) | `price`, `score`, `count` | on bars where its `confirmed` output is 0 |

- *Always* provisional output without `prov`: the rule is **refused** with the reason ("… is provisional (it can change or disappear later): choose a confirmed output or tick 'use provisional values'").
- *Conditional* output without `prov`: null (unknown) on the bars where it is provisional; with `prov` the value as computed.
- `prov` on an output that has no provisional values is refused (it would say something untrue).
- Every other library and TradeDesk output is confirmed at its bar's completion (the definitions' states). Option-pane values, MBO/signal inputs, liquidity flow, footprint and statistics inputs of a completed bar are confirmed.
- Intrabar alerts (§8) read the forming bar: everything they fire on is provisional by construction and is labelled so.

<a id="own-studies"></a>
## 2. TradeDesk's own studies as inputs

Every own-definition study (`src/core/ownstudies.mjs`: `tdeffort`, `tdorp`, `tdagap`, `tdconfluence`, `tddiv`, `tdfvg`, `tdgap`, `tdsessimb`, `tdshift`, `tdswing`, `tdvolswing`, `tdimbrej`) is a `study` part with its settings and a chosen output, computed by the same `computeStudy` as the chart, with the rule's session rule and exchange. Units are the study's declared units (levels and distances in ticks; volume, counts and unit-free values as declared). They read the bars (no input series), so `in` is refused. Missing data stays null as the definitions say (e.g. TD Effort direction on bars without sides).

<a id="footprint"></a>
## 3. Footprint inputs (`fp` part; F09.01–F09.03 options)

`{ k: 'fp', f, p, off }` — one number per bar from the bar's footprint cells, after the footprint's row grouping and size filter (the chart's `footprintCells`, now in `src/core/barcalc.mjs`, one implementation):

| Setting `p` | Meaning | Default |
|---|---|---|
| `rows` | ticks per row (anchored at tick 0) | 1 |
| `minSize`, `unit` | size filter: only prints (`print`) or aggressive orders (`order`) of at least `minSize` contracts; 0 = off | 0, `print` |
| `ratio`, `minVolume`, `stack` | imbalance ratio, minimum volume, rows in a stack | 3, 5, 3 |
| `compare` | `diagonal` or `horizontal` (same price) | `diagonal` |
| `zero` | zero opposite: `minimum`, `skip`, `any` | `minimum` |

Outputs `f`: `buyImb` / `sellImb` (imbalance rows), `stackedBuy` / `stackedSell` (stacked runs), `domBuy` / `domSell` (rows where buy > sell / sell > buy; equal neither; no-side ignored), `volume` / `delta` (contracts in the drawn cells, buy − sell), `poc` (the drawn rows' POC, a price level).

Unavailable (null): a bar with no or an incomplete footprint (history bar without a full profile); imbalance, dominance and delta on a bar without aggressor sides; any output with the size filter on a bar without trade sizes (history) or without the tape.

**Hand-worked bar** (rows sell / buy / no side): 100: 10/2/0, 101: 4/40/1, 102: 1/15/0, 103: 0/20/0, 104: 6/6/0.
- Diagonal, ratio 3, minimum 5, zero *minimum*: buy rows 101 (40 ≥ 3·10), 102 (15 ≥ 3·4), 103 (20 ≥ 3·1); 104 has bid 0 below: 6 < 5·3 → no. `buyImb` 3, `stackedBuy` 1, `sellImb` 0.
- Zero *any*: 104 counts on both sides → `buyImb` 4, `sellImb` 1 (bid 6 against ask 0 above).
- Horizontal: buy 101, 102, 103 (20 against 0: 20 ≥ 15) → 3; sell 100 (10 ≥ 3·2) → 1.
- `domBuy` 3 (101–103), `domSell` 1 (100); `poc` 101 (45 contracts); `volume` 105, `delta` 83 − 21 = 62.
- Rows of 2: rows 100 = 14/42/1, 102 = 1/35/0, 104 = 6/6/0; buy at 100 (42 against 0 below: ≥ 15) and 104 (6 ≥ 3·1, ≥ 5) → `buyImb` 2, not adjacent rows → `stackedBuy` 0 at stack 2.

The existing order-flow conditions (`flow` stacked buy/sell) also take `compare` and `zero` (defaults unchanged).

<a id="statistics"></a>
## 4. Bar statistics inputs (`stat` part; F09.07)

`{ k: 'stat', f, p: { cotFrom }, off }` — the chart's statistics grid (`barStats`, now in `src/core/barcalc.mjs`): `unknown` (no-side volume), `duration` (s), `volRate`, `tradeRate` (per s), `avgTrade`, `avgOrder`, `buySell`, `cotHigh`, `cotLow` (contracts), `cotHighPct`, `cotLowPct` (%), `sessionVolume`, `sessionDelta`. `cotFrom` `first` (default) or `last` print at the extreme. Unknown exactly as the grid's table says (history bars: orders, COT, rates where unknown). Session rows use the rule's session rule; the **first session of a run is unknown** unless its first bar starts at the session open (the data may begin inside it). COT needs the tape (a Run freezes it; alerts use the market's).

<a id="mbo"></a>
## 5. Order-flow signal and MBO-derived inputs (`mbo` part; F13.01/F13.02, E19 groundwork, F08.02)

`{ k: 'mbo', f, p, off }` from the desk's signals as published (server detectors, rules v2), each with its size history `hist` [[known µs, size]…]:

- `iceberg` — signed iceberg contracts **booked in the bar**: each size increase counts once, at the time it became known; + for an iceberg on the bid (passive buyer), − on the ask. `icebergCum` — the session's running total.
- `stop` / `stopCum` — the same for inferred stop runs (sweeps through a session extreme; + buy, − sell).
- `count` — signals that happened in the bar and were known by its end, filtered by `p.kind` (`any`, `iceberg`, `sweep`, `absorption`, `stopRun`), `p.basis` (evidence class: `any`, `native`, `unclassified`, `inferred`, `order-id`, `time-side`) and `p.minSize` (size as known at the bar's end).

**Booking:** an increase known at time *a* counts in the first bar whose end is after *a*; increases known at or after the end of the last completed bar are not used. Totals reset at the bar's session. A size history with a gap (`histGap`) makes the bar where it is booked, and that session's running total from there, unknown.

**Availability:** iceberg values need market-by-order data with passive order ids on trades (the market's MBO book `ready`; on the desk, split by time from the heat columns — [R6](DEFINITIONS.md#r6-mbo-by-time)). Without it they are **unavailable, with that reason** — the editor disables them for that market, a Run returns null and says so in its flags, the Pattern Builder's *Alert on this market* refuses with the reason, and a server alert that reads them on such a market never fires on them (the desk log says why, once). Stop runs, sweeps and absorption work from trades and depth. A replay has MBO exactly when its recording carries it (`D` lines). MBO availability is the market's state when the Run is made (a book that became ready mid-session is not split by time).

**Hand-worked:** 1-minute bars 0, 1 complete, 2 forming. Bid iceberg A, hist (00:30, 3), (00:50, 7), (01:20, 10). Sell stop run at 01:10, size 20. Ask iceberg B, (02:30, 5). → `iceberg` 7, 3; `icebergCum` 7, 10; `stop` 0, −20; `stopCum` 0, −20; B is not used (known after the last complete bar). Without MBO: `iceberg` null, `stop` unchanged.

<a id="liquidity"></a>
## 6. Liquidity added / removed (`liq` part; F12.03, DEFINITIONS F08.05 "Order" MBP fallback)

`{ k: 'liq', f, p: { depth }, off }` — the heatmap's flow tracker (`src/core/heat-flow.mjs`) on the market's 2 s heat columns: `added`, `removed`, `net` (added − removed), `executed` (removals linked to same-side prints at that price) and `unknown` (removed, unknown cause) within `depth` ticks (1–50, default 10) of the best bid / ask. A flow step counts in the bar whose interval contains its end time; a bar holding a heat gap, or reached by no step, is null. **Approximate** (market-by-price sizes, not order events; heat time is the data clock): labelled so. Needs heat columns (a book); a Level 1 market has none — unavailable with that reason. Deep Delta's "Order" unit reads per-order MBO events instead (DEFINITIONS [B1](DEFINITIONS.md#rule-order-unit): the hub's per-order feed, a run's frozen copy or the alert engine's own subscription; bars end at the rule's bar end).

<a id="options"></a>
## 7. Option-pane inputs (`opt` part; F14.07 / E32 / E33)

`{ k: 'opt', f, off }` — the chart's option lower panes on the same per-bar rule (`optionPaneValues`, now in `src/core/rule-inputs.mjs`): `callVolume`, `putVolume` (option contracts traded between chain samples in the bar), `callOi`, `putOi` (the bar's last sample), `summary` (classic net ÷ gross GEX, −1…1), `gex` (classic net GEX, $ per 1 % move). A sample belongs to the bar whose interval holds its time; never an earlier bar. Bars with no sample are null. Classic (assumed +call/−put) values only; Option Delta and classified Summary GEX remain licensed-appendix rows.

**Availability:** the market's option series is the live gamma result's (today, New York date). Replayed markets have none ("no option series for replayed markets: chain captures are not replayed"); a live market whose gamma view is not loaded says "no option series loaded for this market". Bars before the first sample of the day are null.

<a id="windows"></a>
## 8. Session and calendar windows (`when`, `time`; sessions step 10b)

A bar belongs to the window containing its **start** (the rule used by VWAP, CVD and the statistics' session rows). Trade dates, early closes, closed and merged holiday dates come from the exchange calendar (`data/calendar`, 10b) for the instrument's root; outside the calendar's coverage the weekday session table is used and the run says so. The desk server now evaluates rules with the same checked-in calendar (it builds its own `Calendar`; nothing is installed into the replay engine's session rules), so a server alert and a backtest agree on holidays.

`{ k: 'when', w, p }` (true/false):
- `rth` — start in [RTH open, RTH close) of its trade date (an early close cuts the close); `overnight` — in the session but not in RTH.
- `window` — `p.from`, `p.to` (HH:MM) in `p.zone` (default the exchange's): a one-segment custom session (10b `readDefinition` / `segmentWindows`): `from` > `to` crosses midnight (starts the evening before), clipped to the trade date's session, no window on a closed or merged-holiday date, cut at an early close, DST-skipped / repeated times as 10b states.
- `segment` — `p.preset` (a 10b preset, e.g. `cme-globex`) and `p.name` (e.g. `London`).
- `weekday` — `p.days` (1 Monday … 5 Friday) of the trade date.
- `earlyClose` — the trade date has an early close; `holidayHalt` — its session contains a merged holiday's halt.

`{ k: 'time', f, off }` (numbers, minutes): `sinceOpen` (bar start − session open), `toClose` (session close − bar start; early close aware), `sinceRthOpen` (negative before the RTH open), `toRthClose`, and `barOfSession` (1 for the session's first bar of the run, 2 …).

**Hand-worked (ES, America/Chicago):** 2026-11-27 (after Thanksgiving, merged 11-26, early close 12:15): a bar at 12:00 CT is `rth`; `toClose` 15; window 11:00–13:00 holds bars from 11:00 to 12:14 only; 2026-12-25 (closed): no window, `rth` false. A window 23:00–01:00 holds a bar at 23:30 on the evening before its trade date and one at 00:30, not one at 01:00. 2026-11-26 halt: the session opening 11-25 17:00 has `holidayHalt` true.

<a id="alerts"></a>
## 9. Pattern and study alerts (F15.04; DEFINITIONS F15.04 defaults)

- **Bars:** time bars of N seconds (built), or **tick / volume / range / delta bars** (`bars: { kind, n }`) built on the server by `src/core/countbars.mjs` with the chart's rules (a trade is never split; a cancelled print counts for nothing). A count bar is complete when the next bar has started (its end, and so signals inside it, are then known). Renko, vol bars and point-and-figure are refused for alerts (their bars are built from synthetic prices).
- **Completed bars** only (built): each bar judged once, at its completion, only bars completing after the alert was armed, never in hindsight after a correction or history insert, nothing while history back-fill loads; each rule at most once per bar; cooldown per rule; several hits in one pass fire the first unless the cooldown is 0.
- **Intrabar first true** (`intrabar: true`, default off): the rule is also evaluated on the forming bar as if it ended now; the first time it is true in that bar the alert fires once, **labelled provisional** ("PROVISIONAL intrabar"), and that bar never fires again at its completion. Evaluated at most once per second per alert and only when new data arrived. Off: nothing changes.
- **Study alerts** (chart → *Alert on a study…*) take library studies, TradeDesk's own studies and the chart's option panes (`opt:volume`, `opt:oi`, `opt:summary`, `opt:gex`; value comparisons), with the provisional choice of §1, time bars or the chart's tick / volume / range / delta bars, and the intrabar option. Option inputs while the gamma service is not connected to the alert engine are refused when the alert is saved, with the reason; on a replay they read the series built from the replay day's captures at or before the replay clock ([DEFINITIONS H3](DEFINITIONS.md#replay-option-alerts), `feat/residuals-final`); an always-provisional output without the provisional choice is refused.
- **Inputs on the server:** the market's tape, signals, MBO state, heat columns, option series (from the gamma service) and the calendar; the same evaluation as a Run.

<a id="heldout"></a>
## 10. Held-out split in backtest statistics (DEFINITIONS F15.04)

Beside the optional date split, every Run reports a **held-out split by sessions**: the run's complete bars are grouped by session (the rule's session rule); with *N* ≥ 2 sessions, the first ⌊0.7 *N*⌋ (at least 1) are in-sample and the rest held out. A hit belongs to the session of its signal bar. Shown and exported (`results.heldOut`, `settings.heldOut`) with both samples' statistics and costed statistics; fewer than 30 held-out hits is flagged; fewer than 2 sessions: no held-out split (stated). Example: 10 sessions → sessions 1–7 in-sample, 8–10 held out.

<a id="residuals"></a>
## 11. Residuals batch (October 22, `feat/residuals-pattern2`)

Definitions, with validation examples, in [DEFINITIONS](DEFINITIONS.md#residuals-pattern2) (R1–R9); code `src/core/flow-inputs.mjs`, `src/core/ib-rule.mjs`, `src/core/synthbars.mjs`, `src/core/backtest-csv.mjs`.

- **The 11a flow studies** (`tdpace`, `tdsprint`, `tdspeed`, `tdspeedi`, `tdstops`, `tdicestop`, `tdwall`, `tdreload`, `tdscan`, `tdtracker`) are `study` parts read from the market (a Run's frozen copy; the server's Market), mapped onto the bars by their **ends** (R1). TD Wall `bidThr` / `askThr` and TD Reload `threshold` are refused (newest only).
- **TD Regime** `{ k: 'regime', f }` — per-bar causal replay (R2). **Initial Balance** `{ k: 'ib', f, p }` — levels as known at the bar's end, developing values provisional (R3).
- Study alerts on another study (`input`, R4); Renko / vol / point-and-figure alert bars and typed bars in "+ New alert" (R5); MBO availability split by time from the heat columns (R6); the forming bar's end for intrabar signal inputs (R7).

## Not built / limits

- Chart study inputs from MBO-derived series (the chart's input list lives in `chart.ts`, another lane): the series exists (`mboSeries`); Pattern Builder studies of studies can take it now.
- TD Regime (E20) as a rule input: built (residuals batch, R2).
- Option inputs in backtests of past days: chain captures are not turned into a per-bar series for days other than today.
- Server option inputs need the gamma service's series handed to the alert engine (`optionSeries` hook): one wiring line in `service.mjs` (another lane), stated in the handoff; until wired, option alerts are refused with that reason.
- Offline evidence only; Windows/browser/desk acceptance remains.
