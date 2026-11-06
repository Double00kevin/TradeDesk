# Chart construction, drawings and inspection — rules

PROJECT ordered-plan step 4 (F06.01–F06.07, F07.01–F07.07, F19.02–F19.06). Every rule here was written before its code; tests
work their expected values by hand from raw trades (`tests/desk-chart-step4-*.test.mjs`). Our implementation throughout; no
vendor equivalence is claimed.

<a id="bars"></a>
## Bars (F06.01–F06.04; `src/desk/bars.ts`)

Common to every bar type: a cancelled trade counts for nothing (it stays in the tape for the record); a corrected trade counts
as corrected; bars keep the trades' tape indexes (`first`, `last`). Bars are rebuilt from the tape whenever it is replaced
(corrections, history inserts), never patched.

- **Time bars (seconds, minutes, hours).** Half-open `[start, start + period)`; aligned to UTC when the period divides an hour,
  otherwise to the open of the chart's current session. All loaded bars, earlier sessions' included, are on that one grid,
  so on a size that does not divide a day (75 minutes), or that divides the day but not the hour across a daylight-saving
  change (45 minutes, 4 hours), an earlier session's first bar need not start at its own open (each bar's contents are exact
  for its window; per-session studies report a history bar that crosses an open). When the session changes — the evening
  roll, or a replay's first print replacing its first recorded event as the start — such a chart counts its bars again from
  the new open, live bars and kept history alike, as a chart opened then would (V1 reconciliation 7A, November 6, 2026).
  **An empty period has no bar**: the time axis is a bar axis and nothing is
  invented for a period without trades (no flat bar, no volume).
- **Day, week and month bars** (`{ kind: 'period', unit, count }`, labels `1D`, `1W`, `1Mo`). A trade belongs to the
  *trading date* of its session (`core/session.mjs tradingDate`: evening-open sessions count toward the next day; DST from the
  zone database). Day: the trading date; week: the trading dates of one Monday–Sunday week; month: one calendar month of
  trading dates; `count` > 1 groups consecutive periods counted from 1970-01-05 (weeks), 1970-01-01 (days) or January 1970
  (months). The bar's `start` is 00:00 exchange time of the period's first calendar day (day: the trading date; week: its
  Monday; month: the 1st) — a label key, the same for tape and history bars. Saved charts with a whole-day time spec
  (`{ kind: 'time', seconds: 86400 × n }`) are read as `n` day bars.
  - History: a day/week/month chart requests the provider's daily rows (Rithmic `daily`) for the history window and
    groups them by the row's trading date (its `date` field, else the trading date of its start). History rows carry no
    trade sizes or intrabar order (below). **A daily or weekly row with traded volume and zero aggressor volume on both
    sides has no sides** (Rithmic daily rows set the side flags with zero volumes): its buy, sell and delta are unknown
    ("—"), never 0 (October 21). Minute rows keep their values (a minute can hold only no-side prints, e.g. an opening
    auction).
  - The current period holds earlier days from history and today's trades from the tape: they are joined into **one** bar,
    marked *mixed* (its footprint and side totals are only as complete as each part; the readout says so). When either
    part has no sides the bar's delta is unknown: the readout shows "ΔV —" with the tape part's delta in its hover text,
    and the hover details / Inspector add a "tape part" line (volume, buy, sell, Δ of today's trades) — the tape part's
    delta is never shown as the bar's delta.
- **Bar type and history window changes.** Changing the bar type rebuilds the bars from the tape and **requests the history
  of the new type again** (time bars: minute history; day / week / month: daily rows), once; a change of history precision
  or of the bar type's own window (intraday history days for time bars, period history days for day / week / month bars)
  drops the loaded history and requests the new window, once; the other window setting changes nothing (it is kept for
  the other bar types). A request for the same window (same market, bar type, days and session) is never repeated. (Before October 21 a bar-type change dropped
  the history and did not ask again.)
- **Bar state** (readout, hover, inspector): *forming* — the newest bar while its period has not ended by the data clock
  (time and period bars) or the newest bar of a non-time type (it can still grow); *complete* — otherwise; *corrected* —
  `corrected` trades or an unresolved correction, shown with the counts (existing `barQuality`). The data clock is the
  replay position for a replay market (a paused replay is never "complete" because time passed outside it), else the
  computer's clock (live: the bar closes on exchange time; the countdown is as exact as the computer's clock).
- **Tick (trade-count), volume and delta bars (F06.02).** Thresholds are checked before each trade is added: a bar closes
  once its trade count / volume / |buy − sell| has *reached* the threshold; the next trade opens the next bar. **A trade is
  never split**: the trade that reaches the threshold stays whole in its bar, so a volume bar can hold more than its size
  (the *overshoot* = volume − size, shown in the hover) and a single trade larger than the size simply closes the bar it
  joins. Every trade's identity (tape index) and the total volume are preserved: the bars' volumes sum to the tape's
  uncancelled volume. **Delta bars need aggressor sides**: trades without a side do not move delta; when part of the
  volume has no side the chart says so ("delta bars: N contracts without aggressor side do not count"); a market with no
  sided trades at all builds no delta bars and says why.
- **Range bars.** A bar closes when its high − low reaches the range; a trade that would make it exceed the range opens the
  next bar instead (gaps are not filled: the new bar starts at the traded price). Unchanged.
- **Renko.** Bricks of N ticks from the previous brick's close; a reversal needs 2N. A move of several bricks completes
  several bricks at once: the bricks between hold **no trades** (`first` = −1, zero volume) — their open/close are brick
  levels, never executed prices; they are drawn as bodies without wicks. A brick's high/low are the traded extremes inside
  it (wicks). Unchanged, except that empty bricks are now drawn (before, they were skipped) and the forming brick's close
  is its open until it completes.
- **Vol bars (target / reversal; `{ kind: 'vol', target, reversal }`, label `10/4VB`).** A bar grows until its range
  (high − low) has reached `target` ticks. From then on it closes on the first trade that moves `reversal` ticks back from
  the bar's most recent extreme (the later of the newest high or newest low): after a new high, a trade at ≤ high − reversal;
  after a new low, a trade at ≥ low + reversal. That trade opens the next bar (it is not in the closed bar). Before the target
  is reached no reversal closes the bar. Trades are never split; bars hold only traded prices.
- **Point and figure (`{ kind: 'pnf', box, reversal }`, label `4x3PF`).** Boxes are `box` ticks, aligned at tick 0 (box k
  covers ticks [k·box, (k+1)·box)). Each column is one bar. The first column's direction is set by the first trade that is
  a whole box away from the first trade's box. An X column (up) extends when a trade reaches a higher box; it reverses into
  an O column when a trade is `reversal` boxes (or more) below the column's top box; O columns mirror this. The reversing
  trade starts the new column, whose first box is one box beyond the previous column's extreme toward the trade. A column's
  `open` / `close` are its first / last box (bottom or top, by direction) and `high` / `low` its extreme boxes' edges — box
  levels, which may be prices that never traded; **its volume and footprint hold only the prices that traded**, in the
  column whose time they traded in. Footprint rows at untraded box prices are empty. In candle or body style the columns
  are drawn as X / O per box.
  **Close method** (`{ kind: 'pnf', box, reversal, method: 'close', base }`, label `4x3PFc1m`; chart residuals batch): the
  boxes move only on the **close** (last trade) of each completed `base`-second interval (default 60 s, aligned like time
  bars), with the same extend / reversal rules; an interval's close is read when the first trade of a later interval
  arrives (the forming interval's close is never used — replay: nothing after the position). A reversing close starts the
  new column **with that next trade**; the closing interval's trades stay in the column they printed in (trades are never
  moved). Before the first close the column shows the first trade's box (provisional). Volume and footprint hold every
  traded price of the column, which may lie outside its boxes (the boxes come from closes).
- **History precision (F06.04).** A time chart can load provider *minute* history before the tick tape (`minute`, default)
  or show the *tick* tape only (`tick`: no provider history; the chart starts where the tape starts). Minute history bars
  are drawn on a shaded band with the label "minute history" at their boundary; their footprint is minute-profile volume
  (no intrabar order, no trade sizes), so: statistics that need prints are unknown ("—"), the size filter shows "no trade
  sizes", COT anchors are minute-level. Non-time bar types never use minute history (unchanged).
  **Where history meets the tape** (V1 reconciliation 7A, November 6, 2026): intraday history — minute rows, or the earlier
  sessions' prints of tick precision — is kept only before the first loaded trade; from it on the tape counts every print.
  A history row that spans that trade holds prints the tape also has and cannot be split, so it is left out. Only what it
  holds beyond the loaded trades inside it traded before that trade; when that is more than nothing, the readout says how
  much ("history row … spans the first loaded trade …: N of its volume is not in the loaded trades and is not shown"). A
  tape back-filled from the session open usually holds the whole row, and nothing is said; a tape without trade sizes
  (Schwab's level-1 last prices) cannot be compared, and nothing is said either. **Day, week and month charts** use the
  same rule by trading date: daily rows are kept for dates before the first loaded trade's, that date and later are the
  tape's — when that date's row holds more volume than the loaded trades, the row still gives the day's open, high and low
  and the volume they do not hold (said) — so after the evening roll the closed session is not counted twice; on a
  tape without trade sizes the daily rows are all kept, as before. History and the tape sharing the first live bar's period are
  one bar ("history + tape"), each print counted once. When nothing is loaded for 5 minutes or more between the history (or
  the session start) and the first loaded trade, the readout says "nothing loaded from … to …".
  **History replies are stated** in the readout: a failed request ("minute history failed: timeout — none is shown"), a
  refusal ("the provider refused the request (code N) after K row(s)"; code 7, no data, is not one), no rows ("no minute history
  returned for the D day(s) asked"), and a reply starting later or ending earlier than the window asked by more than 4 days
  (a weekend and a holiday). The same applies to daily history ("daily history …").

<a id="series"></a>
## Price series (F06.05; `src/desk/chart/series.ts`)

Presentation only: no source number or study input changes (tested: every study value is identical across series modes).

- *Candles*, *OHLC bars*, *line* (close), *body only* (candle bodies, no wicks), *hidden* (no price series; studies,
  profiles and drawings still drawn; the readout still gives OHLC).
- *Colour by*: direction (close ≥ open: up colour) or **delta** (buy − sell > 0 up colour, < 0 down colour, 0 or no sides
  the neutral colour; bars without aggressor sides are drawn neutral, never as 0).
- *Volume width*: candle/bar width ∝ the bar's volume ÷ the largest volume among the visible bars, between 20 % and 100 %
  of the bar spacing (an empty Renko brick: the minimum). Bar centres stay where they are.
- *Colours per element* (View → Series and footprint colours…): body up / down, wick up / down, no-side bars (colour by
  delta) and the line series, each a chosen `#rgb`/`#rrggbb` or the theme's (`seriesColors`; a malformed saved colour is
  dropped). The footprint has its own per-part colours (bid / ask bars and delta backgrounds, POC, volume, plain text, sell /
  buy imbalance marks; `footprint.colors`, reported when malformed). Colours never change a value.

<a id="markers"></a>
## Markers (F06.06)

- **Current price line**: unchanged (last uncancelled print).
- **Price-axis tags** (round 6): the last-price tag sits at its price; a bid / ask tag that would overlap a tag already placed (an
  ask or bid one tick from the last price) is stacked a whole tag height away from it — the ask up, the bid down — with a
  2 px notch at its own price on the axis edge, so every tag stays readable. The crosshair's price label and a linked
  crosshair's (F07.04) are part of this stacking (round 7): the label stays at the pointer's (linked) price, drawn on top; each
  tag or the countdown it would cover — or that a moved tag would then cover — is drawn again just past it (the last-price tag
  towards its own price's side, the ask up, the bid and the countdown down; the other way at the plot's edge), its first place
  cleared, so the last price and the countdown always read and nothing shows twice (inspection hook
  `overlay.dataset.axisStack`). Time axis: the bottom-right caption (bar type · time zone, "1m · CME time") is drawn whole —
  from the plot's right edge + 4 when it fits the axis column, else ending 2 px inside the column's right edge and reaching
  left under the plot (round 7: its last letter was cut at the canvas edge); a time label that would reach it is left out.
  Lower-pane axis readouts ("caption value") fit the axis column: a caption too long for both readouts of its scale is cut
  alike for both ("thres. 720", "pr. 7677.25"), else left out — never clipped (round 7: TD Reload's "threshold 64.").
- **Bar countdown / progress** (price axis, under the last-price label and any bid / ask label touching it — above them near the plot's bottom; no grid price is printed under these labels — and readout; the newest bar while forming): time
  bars — time left to the bar's end by the data clock (`m:ss`, `h:mm:ss`; "ended" when the data clock passed it but no
  later bar exists yet; redrawn once a second); day / week / month bars — the trading date the forming bar reached (their
  end is a calendar boundary, not a session close, so no countdown); tick bars `n/N T`; volume bars `v/N V`; delta bars
  `|Δ|/N Δ`; range bars `range/N ticks`; Renko — ticks to the next brick up / down; vol bars — the range to the target, then
  the reversal price; point and figure — the next box up / down and the reversal price. Never a guess when data stops.
- **Previous close change** (readout): last price − the *previous session's last trade* (the chart's own bars: the close of
  the last bar whose session is before the current one) and the percentage. When no earlier session is loaded it reads
  "prev close: not loaded" — never a value from another source. The exchange's settlement (Instrument stats) is a different
  number and is not used here.
- **Halted / closed / pre-open**: the readout states the market state at the store's clock from the exchange calendar
  (docs/SESSIONS.md#market-state: holidays, early closes, scheduled halts) with the exchange's market mode, which wins when
  received ("market halted — Thanksgiving Day halt 12:00 (calendar)"). Without that (no calendar host) the market mode alone
  ("market mode: Halted"). A pause inferred from silent tape (no trades while open) is not claimed: it needs a definition on
  real data.
- **Session-start markers**: unchanged (dashed session breaks at each reset segment).

<a id="navigation"></a>
## Navigation (F06.07)

All of these are view choices of one chart: none changes another chart's view or clock, starts a provider, or moves a
replay. (Crosshair linking is separate, F07.04.)

- Horizontal pan (drag the plot, Shift+wheel, ←/→ five bars, PageUp/PageDown one page); **vertical pan** (drag the plot
  vertically, ↑/↓ a tenth of the plot) — with auto scale on, a vertical pan turns auto scale off (stated in the menu);
  horizontal zoom (wheel, +/−, drag the time axis); price-scale resize (drag the price axis, wheel over the price axis,
  Ctrl+wheel).
- **Fit all bars**: spacing so every bar fits the plot (at least 1 px per bar), newest at the right margin.
- **Auto scale** (fit prices to the visible bars; double-click the axis) and **return to latest** (End/Home, button).
- **Follow latest**: when on, a new bar keeps the newest bar at the right margin; any horizontal pan away turns it off;
  the menu toggle sets it explicitly.
- **History arriving or replaced** (first load, another history window, a bar-type change, the late history of a reopened
  replay): a following view is placed at the newest bar plus the right margin; a view that does not follow keeps **the time
  at its right edge** (the bar starting at or before that time, with the same fraction of a bar) — never a shift by the
  change in the bar count. While that time is not yet in the bars and history is still due, the view waits at the oldest
  bar and is placed when the history arrives. A horizontal pan or zoom by the user meanwhile replaces the kept time.

<a id="drawings"></a>
## Drawings (F07.01–F07.03, F07.07; `src/desk/chart/drawings.ts`)

**Styles (F07.02).** Drawings → Drawing styles…: every named style with its values and the drawing types it is the default
for; rename (the defaults follow; a used name or a `default:` name is refused), delete (types that used it go back to the
theme's style), set it as a type's default. A style is copied onto a drawing when applied, so renaming or deleting it never
changes an existing drawing. **Profile range tool** (VP↔ in the drawing toolbar, F09.04): drag across bars → the span from
the first bar's start to the last bar's end becomes a typed range (`from → to`, exchange time, whole minutes: from rounded
down, to up) of an enabled *Session profiles* study in the typed-ranges layout, or of a new one.

**Anchors.** A drawing's points are `{ time, tick }` in the instrument's units: `time` in µs (the start of the bar under
the pointer when placed on a bar; beyond the newest bar, the bar time extrapolated by the newest bar's duration) and `tick`
an integer tick (the pointer's price rounded to the nearest tick). Zooming, panning or changing bar type never moves an
anchor (they are not bar indexes); a drawing whose times are outside the loaded bars is drawn from extrapolated positions.

| Type | Points | Drawn | Hit test (px) |
|---|---|---|---|
| Horizontal line | 1 | full width at the tick, price label | within 5 of the line |
| Horizontal ray | 1 | from the anchor to the right | within 5, right of the anchor |
| Vertical line | 1 | full height at the time | within 5 |
| Trend line | 2 | segment | within 5 of the segment |
| Ray | 2 | from A through B to the plot edge | within 5 of the segment A–B |
| **Parallel channel** | 3 | line A–B and the same line through C (shifted by C's price offset from the A–B line at C's time), lightly filled | within 5 of either line |
| Rectangle | 2 | box, lightly filled | inside the box ± 4 |
| Fibonacci retracement | 2 | levels 0, 23.6, 38.2, 50, 61.8, 78.6, 100 % of B − A from A, each `tick = A + (B − A) × r` (fractional ticks kept, labelled with the price rounded to the tick) | inside the levels' box |
| **Fibonacci projection** | 3 | levels 0, 61.8, 100, 161.8, 261.8 % of B − A from C: `tick = C + (B − A) × r` | inside the levels' box |
| **Price fan** | 2 | rays from A through (B's time, A + (B − A) × r) for r = 1/3 (33.3 %), 0.5, 2/3 (66.7 %) and 1, to the plot edge | within 5 of any ray (from A) |
| Text | 1 | the note at the anchor | within the text box |
| Measure | 2 | price change, ticks, value per contract, bars between | within 5 |
| Volume profile (time/price box) | 2 | profile of the trades inside the box (below) | inside the box |
| **Reward / risk** | 3 | entry, stop and target lines with the analytical measurement (below) | within 5 of a line |

- **Labels** (fib / fan levels, measure, reward / risk, horizontal-line prices, volume-profile box totals, text notes) are
  drawn in the plot's final label pass, over the candles and overlays, each on a chip of the chart colour where the drawing
  puts it — never moved or left out (round 6; the glyphs of study marks are still drawn over them).
- **Edit / delete / keyboard / undo.** Click selects (handles shown); drag a handle to move that point, drag the body to
  move all points; double-click opens the drawing dialog (colour, width, dash, text, locked, style). With a drawing
  selected: Delete/Backspace deletes; ↑/↓ moves it one tick (Shift: ten ticks); ←/→ moves it by one bar duration of the
  bar it is anchored on; Escape deselects. Locked drawings are not hit (edit them from the dialog or the drawing list).
  Every change — place, move, nudge, dialog edit, style, delete, delete-all, paste, import — is one undo step (Ctrl+Z /
  Ctrl+Y; per instrument, 100 steps).
- **Volume profile of a time/price box (F07.02).** Counts the trades with time in `[min(A, B), max(A, B))` and tick within
  `[min, max]` of the two anchors' ticks: from the tape where it covers the box (exact trade times); for minute history bars
  inside the box, the bars' minute profiles (stated in its label "includes minute history"). POC is the largest row (ties:
  the lower price, the desk rule).
- **Drawing styles (F07.02).** A named style holds colour, width, dash, fill opacity, text size and extend-right. Saved in
  the style library (versioned, below); applying a style copies its values onto the drawing (later changes to the style do
  not change existing drawings); a default style per drawing type is used for new drawings.
- **Reward / risk (F07.07).** Points: entry, stop, target (a long when target > entry; a short when target < entry; target on
  the entry's wrong side is refused). Risk = |entry − stop|, reward = |target − entry| in price, ticks and currency per
  contract (tick value), ratio = reward ÷ risk. Optional analytical outcome: after the entry anchor's time, which of target
  or stop **traded first** in the tape (exact prints); bars from minute history count only per bar, and a bar that reaches
  both is "both in one bar — order unknown". Measurement only: no order, quantity, account or journal input.
- **Copy between charts and annotation files (F07.03).** Drawings are tied to one instrument (`EXCHANGE:SYMBOL`) and its
  tick size. *Copy* puts the selected (or all) drawings on the desk's drawing clipboard with their instrument; *paste* into a
  chart of the **same instrument** adds them as they are (new ids). Any other instrument is **refused** unless the user
  chooses the explicit transform *keep prices*: each tick becomes price ÷ the target's tick size, allowed only when every
  price falls exactly on the target's tick grid (else refused, naming the first price that does not); no roll or back-
  adjustment is applied (stated in the confirmation). *Export* writes a JSON file `tradedesk-annotations` version 1:
  `{ format, version, exportedAt, instrument: { key, exchange, symbol, tickSize, priceDecimals }, drawings: [{ ...drawing,
  prices: [price per point] }] }`. *Import* validates format, version and every drawing (type, points, numbers); unknown
  types and malformed records are refused with a reason, never dropped silently; the user chooses add or replace; the
  same instrument / keep-prices rules apply. A file of an older version is migrated and each imported drawing keeps the
  original record (`origin`). Files are saved and opened only by the user (download / file picker); nothing is shared.

<a id="inspection"></a>
## Inspection (F07.04–F07.06)

- **Crosshairs.** Local crosshair: unchanged. Linked crosshair (charts in one link group): the time is shared; a chart of
  the **same instrument** also draws the linked price (exact coordinates); another instrument gets the time only (prices
  differ). A linked time outside a chart's bars is labelled "no bar at this time" instead of being placed on the nearest
  bar.
- **Zoom selection.** The zoom tool (or Alt-drag) draws a box; releasing zooms the plot to its time range (spacing so the
  box's bars fill the plot) and, unless the box is thinner than 8 px, its price range (auto scale off). Escape cancels.
- **Inspector panel (detached readout).** A panel that shows, for the charts of its link group, the bar under the
  pointer (else the newest): the hover details below. It follows the most recently hovered chart of its group. It receives
  the hovered bar whether or not the chart's "Bar details on hover" is on (that option only adds the tooltip on the chart).
  Opened from a chart's menu it starts with that chart's newest bar. **An unlinked chart** (link group none) opens an
  Inspector **bound to that chart** ("Open an Inspector for this chart (unlinked)"): it shows only that chart's bars; its
  link chip can move it to a group (and back to the chart). The binding is saved with the workspace.
- **Hover detail (F07.05).** OHLC, volume, buy / sell / no side, delta (unknown when the bar has no sides), trades,
  aggressive orders (unknown for history), duration — for time bars the **period** (labelled "period 300 s") and the
  statistics grid's duration, bar start to its last print ("start to last print 177.0 s"); for other bar types that
  duration only — bar state; **source** (tick tape / minute history / mixed / daily
  history), **as of** (the newest included print's time; for replay also the replay clock), **quality** (corrected, late,
  unresolved, missing minute profile); the chart's study values at that bar (each study's outputs, "—" when warming up) —
  including the profile / level studies (chart residuals batch): profile levels' developing POC / value area and the naked
  levels still untraded at that bar; the session profile holding the bar (POC / VAH / VAL, and its developing levels when
  on); the Initial Balance of that session (and its extensions); session levels (current session); the higher-timeframe
  candle holding the bar as drawn;
  **execution detail**: the bar's largest print (size, price, side, time) and the number of prints of ≥ the big-trade
  threshold — tape bars only; history bars say "no trade detail".
- **Higher-timeframe overlay (F07.06).** HTF candles (boxes) per HTF period from the chart's own bars, as before, plus:
  *vertical* mode (period separators with the HTF candle drawn in the price column of its period), *limit* (only the newest
  N HTF candles), *extend prior values* (the previous completed HTF candle's open / high / low / close drawn as lines across
  the current period). The **forming** HTF candle (its period not ended by the data clock) is drawn dashed and labelled
  "forming": its high / low are only the bars so far (in replay nothing after the replay position exists), never the
  eventual values.

<a id="workspace-objects"></a>
## Profile columns, templates, presets, themes, export (F19.02–F19.06)

- **Profile columns and panes (F19.02).** Each right-side column and lower pane is configurable in place: drag a column's
  left edge to resize it (40–400 px), drag a pane's top edge to resize it (5–60 % of the chart), and a column/pane menu to
  move it left/right (up/down), set its width (height) or remove it (right-click it). Settings are saved with the chart.
  The session, visible and delta columns also have **Column settings…**: value area 50–95 % (the desk's one definition on
  the same rows; default 70 %, shown in the label as "VA95") and volume numbers auto (rows ≥ 11 px) / on (≥ 7 px) / off.
  A study's own pane follows its study: removing it turns the study off.
- **TPO letters fall back to blocks on short rows.** The TPO column draws its period letters only when price rows are at least
  9 px tall (font = row height, at most 11 px); shorter rows draw blocks, one cell per period, and the column label says so —
  "blocks (zoom for letters)", or "blk (zoom)" when the label is shortened to fit (the Blocks setting itself reads "blocks" /
  "blk"). Zoom the price scale (wheel over the price axis, Ctrl+wheel, drag the axis) until the label loses "zoom" to read the
  letters. Counts, POC and value area are the same in both displays ([STUDIES](STUDIES.md) TPO Display).
- **Versioned objects (F19.03).** Indicator configurations (a study's settings under a name), chart templates, drawing
  styles and shortcut sets are separate libraries, each stored as `{ format, version, items }` (`src/desk/library.ts`).
  Reading an older version migrates it and keeps the original item (`original`); an unreadable library is kept under a
  backup key and reported, never overwritten. Loading a template asks **replace** (the template's analysis settings replace
  the chart's; drawings, instrument and link stay) or **merge** (studies, panes and columns the chart lacks are added;
  everything else stays). A template study this build does not know is kept as a disabled placeholder (shown in the
  Studies dialog as "not available in this version", saved back unchanged).
- **Preset shortcuts (F19.04).** Seven preset slots (P1–P7) in the templates bar. Each slot names a chart template and a
  mode: *replace*, *merge* or *toggle* (on: apply the template, remembering the chart's analysis settings; off: restore
  them). Right-click a slot for its settings. Presets never touch drawings, the instrument or the link group. Customisable
  non-trading keyboard shortcuts (Templates → Keyboard shortcuts): one key per chart action (pan, page, zoom, follow, fit,
  auto scale, latest, drawing tools, presets P1–P7, save / copy image), saved for every chart in this browser; a key another
  action uses is refused, naming that action; Delete, Backspace, Escape, Tab, Enter and Ctrl+Z / Ctrl+Y stay with drawing
  editing and dialogs. Indicator configurations are saved from a study's row in the Studies dialog ("Save settings as…")
  and added from the dialog's saved-configuration list.
- **Themes (F19.05).** Theme colours are semantic: up / down (positive / negative), **unknown** (no-side volume, unknown
  values; new key `unknown`), text, background. The theme check (`themeAudit`, shown live in the theme editor) reports
  text / axis / secondary text below 4.5 : 1 WCAG contrast on its background, and up / down / unknown (and the imbalance
  and DOM bid / ask pairs) closer than 60 in RGB distance. A High Contrast theme is included. Theme changes reach every desk
  window (main and pop-outs) through the shared theme event and storage, as before; the DOM ladder and Time & Sales
  repaint on the theme event (a paused replay has no data change to trigger it — October 24 look review).
- **Screenshot and export (F19.06).** The chart menu offers: save PNG file, copy image to the clipboard (when the browser
  allows it; otherwise it says so and offers the file), each with an optional caption stamped in the image (instrument, bar
  type, time zone, data time and the user's note) — **the caption wraps** to the image's width (breaks between its parts,
  then between words, then characters) and the strip grows by one 16 px line per extra line, so every part, the note
  included, is in the image (one line keeps the 22 px strip); export the drawings (annotation file, F07.03); export the visible bars as
  CSV (start/end times in UTC and exchange time, OHLC in prices, volume, buy, sell, no side, trades, state, source). Nothing
  is sent anywhere.

<a id="options-on-chart"></a>
## Options studies on the chart (chart residuals batch; `src/desk/chart/options-chart.ts`)

Definitions: [DEFINITIONS](DEFINITIONS.md#td-hedging) E29 and [E28](DEFINITIONS.md#td-gex-heatmap) (TradeDesk's own, classic);
the calculations are the gamma panel's (core/hedging.mjs, core/gex-heatmap.mjs).

- **TD Hedging Profile column** (Profile columns / Options gamma → TD Hedging Profile column): for the chain the gamma panel
  would show (live: refetched when the gamma result's capture changes; replay: the capture at or before the replay clock,
  per replay minute), the definition's defaults (Black–Scholes for Schwab stock / ETF chains, Black-76 for options on the
  future; r = q = 0; S0 ± 5 % in 41 points; selection near 2 expiries × 40 strikes ≤ 45 days). Each grid price is
  projected by the chain's ratio onto the chart's ticks; hedge-change bars buy right / sell left, background by class
  (amplifying / attenuating), the neutral crossing(s) dashed, the snapshot time on top; hover: price, underlying price, hedge
  change in shares (and futures through an ETF chain), class, model, contracts and the full label ("estimated, assumed
  +call/−put dealer position, as of …"). A chain captured after the chart's data clock is refused (no hindsight); without
  a chain the column says why.
- **TD GEX Heatmap overlay** (Options gamma → TD GEX Heatmap over the chart; opacity 0.05–1): the E28 buckets (the panel's
  `gex-heatmap` request; a replay's capped at its clock) drawn under the price series — one tile per (5-minute bucket,
  strike) at the strike's projected price, spanning half the distance to the neighbouring strikes, diverging colours around
  0 on the scale of the tiles in view; the provisional bucket outlined dashed; blank buckets stay blank; a bucket whose
  capture has no futures ratio is not placed (counted, said). Hover: strike → price, value ($ per 1.00 move), bucket,
  capture time, the OI-is-the-previous-close note.
- **Call/Put Volume pane**: the live Schwab near-ATM option subset's unsigned per-minute call / put volume (the gamma
  result's `liveOptions.flow`) when it has rows, else the chain-sample increments — never both (different populations); the
  pane's label says which ("live near-ATM subset (N contracts, unsigned, per minute from hh:mm)" / "chain samples").

<a id="adjusted-history"></a>
## Adjusted history in the main chart (chart residuals batch; `src/desk/chart/adjust.ts`)

- **Continuous series** (History → Continuous series; time charts with minute history and day / week / month charts of
  futures): the history is the product's continuous series (core/roll.mjs buildContinuous, docs/SESSIONS.md) — unadjusted,
  back-adjusted or ratio-adjusted — from the contracts' daily rows of the same source, over the chosen roll rule (History →
  Continuous series: roll rule — TradeDesk's default date rule, the Sessions panel's date choices or its volume crossover),
  **ending at the chart's contract** (an older contract's chart ends at it), up to the data clock (nothing later); rolls
  before the loaded window are left out. Intraday: each contract's minute rows in its own span, adjusted by the same daily
  roll differences / ratios (residuals batch 2). Volume, trades and aggressor volumes stay each contract's; ratio-adjusted
  bars are drawn and read out at their exact prices (off the tick grid; calculations keep the nearest tick, stated). A dashed line marks each roll with the contracts and the adjustment ("ESU6→ESZ6 +4.25"); the readout names
  the series. Refused (no common bar, the contract not in the chain) → the contract's own history, said in the readout.
  Tape, depth and footprint are always the actual contract's.
- **Corporate actions** (History → Corporate actions; US stocks / ETFs): the Sessions panel's table applied to the history
  rows — splits by default (prices ÷ ratio, volume × ratio before the ex-date), dividends when chosen (× (1 − D ÷ previous
  close)), via core/corporate-actions.mjs adjustBars' factors, also to each row's VWAP and per-price profile. Only actions with
  an ex-date on or before the data clock's trade date apply (replay: a later split has not happened yet). The rows are kept,
  so editing the table re-adjusts within a second without a new request; the readout names the actions. Prices are placed on
  the tick grid. Symbol changes and mergers into the stock (residuals batch 2, [DEFINITIONS](DEFINITIONS.md#merger)) join the
  older symbols' rows of the same window, effective by the data clock.

