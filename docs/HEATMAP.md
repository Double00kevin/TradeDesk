# Heatmap, regime and MBO evidence rules (step 6c)

TradeDesk's own rules, written October 22, 2026 for branch `feat/heatmap-mbo-step6c` (F12.01–F12.05, F13.01, F13.02, F13.06, E14 labels). Code: `src/core/heat-view.mjs`, `src/core/regime.mjs`, `src/core/heat-flow.mjs`, `src/core/signal-models.mjs`, `src/desk/chart/heat-derived.ts`, the heatmap code in `src/desk/chart/chart.ts`, `src/desk/panels/mbo-panel.ts`, detector labels in `server/desk/signals.mjs` (rules v2, replay engine v8). Tests: `tests/desk-heatmap-step6c.test.mjs`. Analysis only.

<a id="data"></a>
## What the heat data is (F12.01)

- The server samples the book into heat columns: **fine** every 250 ms, kept for the last 30 minutes; **coarse** every 2 s for the whole session (`server/desk/market.mjs`). Each column holds, per price, the bid and ask **displayed size**: market-by-price sizes (implied included) inside the MBP book's range, market-by-order sums beyond it when the order book is ready. A column also carries book updates/s (`e`, MBP + MBO updates since the previous fine column) and the inside spread in ticks (`s`).
- Replay builds the same columns from the recording on the recorded clock, so what the recording holds is what is drawn. Since `fix/server-residuals` each column records its MBP range (`m`): levels inside it are MBP, beyond it MBO (`heatLevelSource`).
- **Coverage** is drawn, never filled: before the first column "no depth recorded"; consecutive columns more than 5 s apart (book not ready, source stopped, nothing recorded) "no depth samples (gap)"; no book updates (`e` = 0) for at least 5 s "stale book". A latest snapshot never stands in for an absent interval. When the fine series is drawn, a dotted line marks where it begins.

<a id="settings"></a>
## Display settings and legend (F12.02)

Chart → Heatmap → Heatmap settings… (or right-click HEAT). Saved per chart; older charts get these defaults.

| Setting | Rule |
|---|---|
| Palette | Theme heat colours, thermal, monochrome, viridis-like, or by side (bid green / ask red, brightness = size). |
| Scale | log (default), square root, linear. Level = 255 × f(size) / f(saturation), clamped 1…255. |
| Saturation | Automatic: the chosen percentile (default 98.5) of the visible sizes ÷ contrast. Fixed: the set size ÷ contrast. |
| Value at a price | Bid size else ask (built behaviour), bid + ask, larger side, bid only, ask only. |
| Size filter | Smallest / largest shown. **Hidden**: drawn transparent but still in the automatic saturation. **Removed**: not drawn and not in the saturation. |
| Book levels drawn | All recorded levels (default), market by price only, or market by order only (beyond each column's recorded MBP range; columns from before MBO was ready have none — never filled from later data). Residuals batch 2; the legend names it. |
| Depth limit | N ticks from each sample's own best bid (down) and best ask (up); 0 = every recorded level. |
| Price resolution | k ticks per row, sizes summed, row keyed by its lowest tick. |
| Time resolution | Automatic (250 ms under 30 min visible, else 2 s), 250 ms, 2 s, or 5 s / 15 s / 1 min buckets whose value is the largest, mean (absent = 0) or last sample. |

The legend (top right of the plot) states the unit (resting contracts, displayed size), the side rule, the resolution and aggregation, the size that gets the top colour and how it was set, what the filter does, and the depth rule.

<a id="flow"></a>
## Liquidity added / removed (F12.03)

Pane "Liquidity added − removed" (Chart → Heatmap). From consecutive coarse (2 s) columns, at the levels within N ticks (default 10) of the **previous** sample's best bid / best ask: size increases are *added*, decreases *removed*. A removal at a bid price is linked to sell-aggressor prints at that price with source time in the interval (ask: buy-aggressor prints), up to the removed size: *removed by executions*. The rest is **unknown cause**: the heat data has level sizes, not order events, so a cancel cannot be told from a modify, and prints without a side are never assigned one. No cancel attribution is claimed. Changes inside one 2 s interval net out. An interval across a gap counts nothing and marks its bar.

Series: added, removed, net, removed by executions, unknown cause; the bar shows net, the cumulative line (inspection hook) the chosen series. Reset: each session (the chart's reset), never, or from an anchor time (set to the data clock when chosen). Decay: half-life H seconds, c(t) = c(t′) × 0.5^((t − t′)/H) + x.

<a id="regime"></a>
## TD Regime and smoothing (F12.04)

The regime is E20 of [DEFINITIONS](DEFINITIONS.md#td-liquidity-regime) (`td-regime` v1), drawn as a strip in **its own 7 px band directly under the price plot** (chart residuals batch: it never covers bars or the plot's bottom labels; one cell per completed minute; grey "no data", faint "warming up"; the hover gives the minute's class) with the current regime, and the forming minute's provisional class, in the chart's readout (its status line). Shown with the heatmap (setting *TD Regime strip*) or, chosen (Heatmap → TD Regime strip also without the heatmap), on any chart; the heatmap setting off hides it everywhere.

- Per minute from the coarse columns: depth = median of sample depths (displayed size within ±10 ticks of each sample's mid; a sample missing a side does not count), u = mean `e`, range = high − low of the minute's prints (cancelled prints excluded; no prints = 0). Ratios against medians of the **previous** 30 minutes' values (minimum 10 minutes, else "warming up"). Classes in order: Stressed, Thin, Active, Thick, Normal; range-only (no heat columns, Level 1): Active, Quiet, Normal.
- A class becomes the regime after 2 consecutive completed minutes (confirmed at the end of the second). A gap minute (5 s rule above, marked on the minute of the column that reveals it and the forming minute it began in) is "no data" and restarts the medians and the candidate run, as does a new session (exchange session start); the confirmed regime is kept.
- Data clock: the newest heat column. The result is a pure function of the browser's arrays, recomputed at most once a second per market and shared by every chart of that market; a replay paused at C shows what a live run showed at C. A print arriving after its minute completed still counts in that minute's range.
- Book speed and spread panes: smoothing none / EMA (α = 2/(n+1), seeded with the first value) / SMA over n bars. A bar containing a heat gap is empty and the smoothing restarts after it; a bar with no sample stays empty. Book-update speed is not execution speed.

<a id="seek"></a>
## Windows and seek (F12.05 code parts)

Regime and flow trackers are kept per market store, fed incrementally from its append-only columns, and rebuilt when the store is reset (snapshot, seek, replay rebind) or its columns were trimmed past what was applied; several charts and pop-outs of one market share them. Settings are per chart. The shared replay clock and seek are unchanged (replay engine).

<a id="evidence"></a>
## Signal evidence and models (F13.01, F13.02, F13.06, E14)

Detector rules v2 (`SIGNAL_RULES_VERSION`). The MBO panel lists the signals with an evidence badge and, on click, the model id and version, rule, inputs, evidence, size history as it became known, invalidation and limitations. A filter shows native / inferred / unclassified only.

| Signal | Evidence class |
|---|---|
| Iceberg (E14) | **native** — the feed's own order id was filled beyond its largest displayed size, or refilled in place (size up or queue priority reset at the same price); **unclassified reload** — the only evidence is the same id re-added after a delete. Needs MBO and the passive order id on trades, both from the feed; otherwise silent. A synthetic (new-id) reload is not detected (TD Reload, step 11). The hidden total is never known. |
| Sweep (E18) | **native grouping** when prints share the aggressor order id from the feed; **inferred grouping** by same exchange time and side otherwise. |
| Stop run | Always **inferred** (sweep through the session high/low). Rithmic trades carry no stop/trigger flag, so stop origin is shown as "not supplied". |
| Absorption (E17) | **inferred** from traded volume against displayed size. |

**Cumulative series (F13.02, before E19):** a ledger by signal id books each size increase at the data time it became known, signed (bid iceberg +, ask −; buy stop run +, sell −), counted once; the MBO panel shows the current session's totals. Without MBO the iceberg series is unavailable (null), never 0. Signals are not revised by trade corrections (built limit), so correction rebooking (C6) is not done yet; E19's lower pane is the later batch.
