# Heatmap, regime and MBO evidence rules (step 6c)

TradeDesk's own rules, written October 22, 2026 for branch `feat/heatmap-mbo-step6c` (F12.01–F12.05, F13.01, F13.02, F13.06, E14 labels). Code: `src/core/heat-view.mjs`, `src/core/regime.mjs`, `src/core/heat-flow.mjs`, `src/core/signal-models.mjs`, `src/desk/chart/heat-derived.ts`, the heatmap code in `src/desk/chart/chart.ts`, `src/desk/panels/mbo-panel.ts`, detector labels in `server/desk/signals.mjs` (rules v2, replay engine v8). Tests: `tests/desk-heatmap-step6c.test.mjs`. Analysis only.

<a id="data"></a>
## What the heat data is (F12.01)

- The server samples the book into heat columns: **fine** every 250 ms, kept for the last 30 minutes; **coarse** every 2 s for the whole session (`server/desk/market.mjs`). Each column holds, per price, the bid and ask **displayed size**: market-by-price sizes (implied included) inside the MBP book's range, market-by-order sums beyond it when the order book is ready. A column also carries book updates/s (`e`, MBP + MBO updates since the previous fine column), the inside spread in ticks (`s`), the MBP-covered range (`m`) and, since `fix/residuals-hub2`, `i` when a book image (1: MBP image `QI`) or a market-by-order rebuild (2: `DE`) was applied since the previous column (coarse columns: since the previous coarse column). Book studies restart their trackers there (DEFINITIONS C7); the coverage view does not draw it. **A book that arrives as whole snapshots** (Schwab's NYSE and Nasdaq books: one `QI` about once a second and never a level update; `IMAGE_BOOK_SOURCES` in `server/desk/market.mjs`, 2026-11-16): each snapshot is the book's ordinary update, not a rebuild. It counts in `e` as one update per price level whose size changed since the previous snapshot (at least one, so `e` is never 0 while snapshots arrive) and does not set `i`. Only the first snapshot after a subscription, a source stop or a feed gap, or onto a book that held nothing (the source's "book gone" empty image came before), sets `i`. Snapshots that stop leave `e` at 0, so the 5 s stale rule below applies as on any book. Before this, every snapshot set `i` and none counted in `e`: a Schwab heatmap read "stale book" throughout and no book study could run on it. Rithmic, the simulator and adapters (an image, then level updates) are unchanged: an image there is a rebuild. The window is ±400 **band** ticks around the last price: on a variable-tick instrument each band's own tick on the common grid; fixed tick: ±400 ticks as before.
- Replay builds the same columns from the recording on the recorded clock, so what the recording holds is what is drawn. Each column records its MBP range (`m`): levels inside it are MBP, beyond it MBO (`heatLevelSource`).
- **Coverage** is drawn, never filled: before the first column "no depth recorded"; consecutive columns more than 5 s apart (book not ready, source stopped, nothing recorded) "no depth samples (gap)"; no book updates (`e` = 0) for at least 5 s "stale book". Each interval at least 60 px wide is labelled ("no depth recorded", "no depth samples (gap)", "stale book (no updates ≥ 5 s)") in the text colour on an opaque chip of the chart colour (round 7: grey on orange heat read faintly; inspection hook `heat.coverageLabels`). A latest snapshot never stands in for an absent interval. When the fine series is drawn, a dotted line marks where it begins.

<a id="retention"></a>
## What the page keeps (browser retention, `fix/browser-heap-growth`, October 23)

Each window's market store (`src/desk/store.ts`) keeps, per watched market:

- **Fine** columns: the newest 7,200 (≈ 30 min), trimmed when 8,000 are held, always restarting at a keyframe — the hub's own `FINE_KEEP`.
- **Coarse** columns: the whole session, at most **43,200 (24 h of 2 s columns)**; past 45,000 the oldest are dropped, restarting at a keyframe (a hub up for days gives a page at most its last 24 h). The page builds live coarse columns from the fine ones (each one's book is the fine book at the column that triggered it) and stores them **delta-encoded** like the hub's series: levels whose (bid, ask) changed since the previous coarse column, (0, 0) for one that emptied or left the window, a keyframe every 40 columns and the first one after a snapshot. Until this fix every live coarse column was a full keyframe: with a ±400-tick book (≈ 800 levels) that is ≈ 10 KB per market every 2 s — the page grew ≈ 190 MB/h on the 12-market endurance run (October 23) and never levelled off. Decoded, every column is the same book as before.
- **Signals**: the newest 4,000 by first arrival (the hub's own list length, `SIGNAL_DEFAULTS.keep`; before: up to 6,000, trimmed to 5,000). Older ones are no longer updated by the hub and are not in a fresh snapshot either.
- Rows of a column are projected and drawn in price order (`projectColumn`), so a book drawn from a keyframe and the same book reached through delta columns give the same image (two adjacent rows can share a boundary pixel row; the higher one, drawn later, owns it).

Session-length data that is kept whole and grows with the session (it is what the charts show): the tape (typed arrays, outside the JS heap), late prints' source times, chart bars and their footprint cells. Per-print source fields stay at the newest 50,000 prints per market (`TAPE_META_KEEP`), the per-order feed at its window (`ORDER_KEEP` / `ORDER_SPAN_US`).

<a id="settings"></a>
## Display settings (F12.02)

Chart → Heatmap → Heatmap settings… (or right-click HEAT). Saved per chart; older charts get these defaults.

| Setting | Rule |
|---|---|
| Palette | Theme heat colours, thermal, monochrome, viridis-like, or by side (bid green / ask red, brightness = size). |
| Scale | log (default), square root, linear. Level = 255 × f(size) / f(saturation), clamped 1…255. |
| Saturation | Automatic: the chosen percentile (default 98.5) of the visible sizes ÷ contrast. Fixed: the set size ÷ contrast. |
| Value at a price | Bid size else ask (built behaviour), bid + ask, larger side, bid only, ask only. |
| Size filter | Smallest / largest shown. **Hidden**: drawn transparent but still in the automatic saturation. **Removed**: not drawn and not in the saturation. |
| Book levels drawn | All recorded levels (default), market by price only, or market by order only (beyond each column's recorded MBP range; columns from before MBO was ready have none — never filled from later data). Residuals batch 2. |
| Depth limit | N ticks from each sample's own best bid (down) and best ask (up); 0 = every recorded level. |
| Price resolution | k ticks per row, sizes summed, row keyed by its lowest tick. |
| Time resolution | Automatic (250 ms under 30 min visible, else 2 s), 250 ms, 2 s, or 5 s / 15 s / 1 min buckets whose value is the largest, mean (absent = 0) or last sample. |

No legend box is drawn on the plot (removed 2026-11-16, Kevin's decision) and there is no setting for one; a saved chart that still carries a legend setting loads normally without it. The values are resting contracts (displayed size); the rules above are read in the settings window.

<a id="flow"></a>
## Liquidity added / removed (F12.03)

Pane "Liquidity added − removed" (Chart → Heatmap). From consecutive coarse (2 s) columns, at the levels within N ticks (default 10) of the **previous** sample's best bid / best ask: size increases are *added*, decreases *removed*. A removal at a bid price is linked to sell-aggressor prints at that price with source time in the interval (ask: buy-aggressor prints), up to the removed size: *removed by executions*. The rest is **unknown cause**: the heat data has level sizes, not order events, so a cancel cannot be told from a modify, and prints without a side are never assigned one. No cancel attribution is claimed. Changes inside one 2 s interval net out. An interval across a gap counts nothing and marks its bar.

Series: added, removed, net, removed by executions, unknown cause; the bar shows net, the cumulative line (inspection hook) the chosen series. Reset: each session (the chart's reset), never, or from an anchor time (set to the data clock when chosen). Decay: half-life H seconds, c(t) = c(t′) × 0.5^((t − t′)/H) + x.

<a id="regime"></a>
## TD Regime and smoothing (F12.04)

The regime is E20 of [DEFINITIONS](DEFINITIONS.md#td-liquidity-regime) (`td-regime` v2), drawn as a strip in **its own 7 px band directly under the price plot** (chart residuals batch: it never covers bars or the plot's bottom labels; one cell per completed minute showing **the regime in force at that minute**; the hover gives the minute's own class beside it — "minute 11:45: class Active · regime in force Normal"). Cell styles (`regimeCellPaint`, round 7 — round 6's faint Normal, grey 0.35, was the warming grey's RGB (51,51,51)), distinct for every class: **current** (a regime in force) — its regime colour, solid (0.85); **provisional** (classified, no regime confirmed since the last restart) — its own class colour hollow: a faint fill (0.22) with 1 px edges in the class colour (0.9; top and bottom always, the sides from 4 px wide); **warming up** — a dim neutral (0.1) with a dotted centre line, no class colour; **no data** — almost clear, hatched with diagonal strokes. The current regime, and the forming minute's provisional class, are in the chart's readout (its status line). On Schwab books (one whole-book snapshot a second) the regime forms as on any book since 2026-11-16 (the snapshots are ordinary updates, see "What the heat data is" above); the readout shows the regime's own label, and the hover over the strip adds what it is measured from there: the NYSE and Nasdaq books only (not the whole market), with book speed = price levels changed from one snapshot to the next. The earlier "not available on Schwab books" sentence is gone with its cause. Shown with the heatmap (setting *TD Regime strip*) or, chosen (Heatmap → TD Regime strip also without the heatmap), on any chart; the heatmap setting off hides it everywhere.

- Per minute from the coarse columns: depth = median of sample depths (displayed size within ±10 ticks of each sample's mid; a sample missing a side does not count), u = mean `e`, range = high − low of the minute's prints (cancelled prints excluded; no prints = 0). Ratios against medians of the **previous** 30 minutes' values (minimum 10 minutes, else "warming up"). Classes in order: Stressed, Thin, Active, Thick, Normal; range-only (no heat columns, Level 1): Active, Quiet, Normal.
- A class becomes the regime after 2 consecutive completed minutes (confirmed at the end of the second). A gap minute (5 s rule above, marked on the minute of the column that reveals it and the forming minute it began in) is "no data" and restarts the medians and the candidate run, as does a new session (exchange session start). A restart also clears the current regime (td-regime v2, `feat/regime-current`; at once when the gap is revealed in the forming minute): it is none until 2 consecutive classified minutes after the restart confirm a class again, and the last confirmed regime is kept only as labelled history (`lastConfirmed` / `lastConfirmedAt`). Strip cells of classified minutes without a current regime are drawn in the provisional style of their class, never the carried colour; the hover says "regime in force: none (since gap / session start; last confirmed X hh:mm)". The readout and the DOM line share one display state (core `regimeDisplayState`): current, STALE, MARKET CLOSED, NO DATA, WARMING, UNCONFIRMED (or "reading the session…"), judged at the market's data clock (live: wall clock; replay: its position) with the exchange calendar's market state.
- Data clock: the newest heat column. The result is a pure function of the browser's arrays, recomputed at most once a second per market and shared by every chart of that market; a replay paused at C shows what a live run showed at C. A print arriving after its minute completed still counts in that minute's range.
- Book speed and spread panes: smoothing none / EMA (α = 2/(n+1), seeded with the first value) / SMA over n bars. A bar containing a heat gap is empty and the smoothing restarts after it; a bar with no sample stays empty. Book-update speed is not execution speed.

<a id="seek"></a>
## Windows and seek (F12.05 code parts)

Regime and flow trackers are kept per market store, fed incrementally from its append-only columns, and rebuilt when the store is reset (snapshot, seek, replay rebind) or its columns were trimmed past what was applied; several charts and pop-outs of one market share them. Settings are per chart. The shared replay clock and seek are unchanged (replay engine).

<a id="evidence"></a>
## Signal evidence and models (F13.01, F13.02, F13.06, E14)

Detector rules v3 (`SIGNAL_RULES_VERSION`; v3 = corrections and synthetic icebergs, `fix/residuals-hub2`). The MBO panel lists the signals with an evidence badge and, on click, the model id and version, rule, inputs, evidence, size history as it became known, invalidation and limitations. A filter shows native / inferred / unclassified only.

| Signal | Evidence class |
|---|---|
| Iceberg (E14) | **native** — the feed's own order id was filled beyond its largest displayed size, or refilled in place (size up or queue priority reset at the same price); **unclassified reload** — the only evidence is the same id re-added after a delete. Needs MBO and the passive order id on trades, both from the feed; otherwise silent. **synthetic (hypothesis)** — filled-out orders replaced by new order ids at the same price ([TD Synthetic Iceberg](DEFINITIONS.md#td-synthetic-iceberg); off by default, Connection → Signal detection). The hidden total is never known. |
| Sweep (E18) | **native grouping** when prints share the aggressor order id from the feed; **inferred grouping** by same exchange time and side otherwise. |
| Stop run | Always **inferred** (sweep through the session high/low). Rithmic trades carry no stop/trigger flag, so stop origin is shown as "not supplied". |
| Absorption (E17) | **inferred** from traded volume against displayed size. |

**Cumulative series (F13.02, before E19):** a ledger by signal id books each size increase at the data time it became known, signed (bid iceberg +, ask −; buy stop run +, sell −), counted once; the MBO panel shows the current session's totals. Without MBO the iceberg series is unavailable (null), never 0. Corrections rebook (C6, below); E19's lower pane is built (11a).

<a id="corrections"></a>**Corrections (rules v3).** The hub remembers, for the last 65,536 prints that carry a source trade id, the sweep, absorption flow and passive order each fed. A trade cancel or correction of one re-evaluates those signals at the data clock: still qualifying → *revised (correction)* (new size and details, `revisions` [[at, size]]); no longer qualifying (a sweep under the level count, absorption under its threshold, an iceberg no longer over its peak without a refill) → *withdrawn (correction)* (`withdrawn` = at); a later correction can reinstate it. A sweep left short of the session extreme keeps its record with `stopRunWithdrawn`. The correction log names the signals it changed. Iceberg fill totals use corrected values from then on, so a correction can also make a later fill qualify. Not revised: prints without a trade id, the aggressive-order size percentile behind the auto absorption threshold, signals already dropped from the kept list (4,000), and a correction never creates a sweep afterwards. The MBO panel's inspection lists revisions as evidence and a withdrawal as the invalidation; Stop Spotter lists a withdrawn sweep as such and never counts it.
