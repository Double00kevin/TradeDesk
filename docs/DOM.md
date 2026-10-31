# DOM ladder — rules (F11.01–F11.06, DOM catalog variants)

Code: `src/desk/dom.ts` (`DOM_VERSION` 2 — the calculations), `src/core/domstudies.mjs` (the October 22 variants and strip settings), `src/desk/panels/dom-panel.ts` (drawing, settings), `src/desk/store.ts` (book health). Written October 21, 2026 for branch `feat/dom-step6b` before the code. TradeDesk's own rules; no vendor formula or equivalence is claimed. The DOM is read-only: nothing in it sends an order (D02).

## Conventions

- **Units and events are kept apart.** Every column has a unit and says whether it shows *resting* quantity (passive, a state of the book), *executed* quantity (trades, events), a *change* of resting quantity, a *count* or a *price mark*. The unit line under each header says which (the VP column in percent units says "% session"); the header hover gives the full definition. Resting and executed numbers are never added together.
- **Unknown is never a side.** Prints without an aggressor stay in their own quantity (*No side*, "(?n)") and are drawn in the theme's semantic **unknown** colour (`unknown`, the same key as the chart). They count in volume, never in delta, bid/ask-traded or buy/sell.
- **Cancelled prints count for nothing** (they stay in the tape for the record). Corrected prints count at their corrected values; a correction re-sends the market (resnapshot), and every DOM column is rebuilt from the tape.
- **Data clock.** "Now" for windows, resets and staleness is the data clock: live, the wall clock; replay, the replay clock — the later of the window's own replay position (`replayAt`, moved by every message it applied) and the hub's replay status clock (sent once a second, so behind a busy playing replay, but the only one that moves for a quiet market). A reset pressed during a replay starts at the replay clock, never at the computer's time.
- **No future data.** Every value is a function of the store's state at the replay position (tape, book, signals, heat columns, statistics) and the data clock; `tests/desk-replay-causal.test.mjs` compares the DOM digest of a replay paused at C with one built from a recording ending at C.

## F11.01 — spread, ticks and coverage

- **Spread** = best ask − best bid from the BBO, in ticks and in price units (ticks × tick size): "1 tick (0.25)". Locked (0) and crossed (< 0) books are named; one side missing → "one-sided"; none → "—". When the book's own best levels differ from the BBO the footer says "BBO ≠ book" (the two arrive on different lines; a moment's difference is normal).
- **Coverage.** Market-by-price (MBP) rows exist from the deepest published level to the best price on each side; inside that range an empty row is a real zero. Beyond it, rows are covered only by market-by-order (MBO) when it is ready and the source allows it; otherwise they are **not covered** (drawn with a faint background, value "·" in the inspection data, never 0). The footer's coverage line: venue (exchange) and source, tick size, MBP levels per side with their price range, and MBO levels beyond the MBP range.
- **Order counts** are the source's own: MBP per-level counts when the feed reports them, MBO counts when MBO is used. An MBP level without a count shows nothing (never inferred from size).

## F11.02 — book source and minimum order size

- **Source per DOM:** *Auto* (MBP inside the published depth, MBO beyond it when ready — the earlier behaviour), *MBP only*, *MBO only* (individual orders, implied liquidity excluded). MBO only while MBO is not ready falls back to MBP and says so.
- **Minimum order size** (0 = off) filters individual resting orders: a level shows Σ size and the count of its orders with size ≥ N. It needs MBO; with MBP alone it is "unavailable: needs MBO" and the ladder stays unfiltered (stated in the footer). With the filter on, every bid/ask row uses MBO orders (implied excluded, stated). Orders of the visible rows are read (`level` requests) when a row has no read, as soon as its MBO size or order count changes, and every 5 s ([DEFINITIONS R11](DEFINITIONS.md#td-order-filter-incremental)); a row whose read is stale shows the unfiltered MBO total, dim, until the new read answers — never a stale filtered value. An order whose size the source did not supply (MBO size −1, held as 0 by the hub) shows "?" in the count ("3+?1") and is left out of the size sum, which is labelled partial.
- **Market-maker exclusion** is not offered: MBO order ids do not identify participants (BLOCKED, licensed-data appendix).

## F11.03 — columns

- Columns: Pull/stack, Sold, Bid, Price, Ask, Bought, No side, Last, session VP and Δ, order counts, market makers (MMs), VWAP, change from prior close / open, Big Trades, Signals, and the user profiles below. Each can be shown, hidden, moved (header menu) and **resized** (drag a header edge, or the width in settings; 24–240 px, saved).
- **Market makers (MMs; October 31, Schwab books only — [LIVE_PROTOCOL](LIVE_PROTOCOL.md#schwab-books)):** the quotes behind the row's level as the source reports them, largest first — two named with their shares ("NSDQ 300 · ARCA 250 +2"), the rest counted; hovering a row shows every quote with its venue (Nasdaq / NYSE) and quote time. On a Schwab stock *#Ord* is the summed quote count across both exchanges, the Bid / Ask sizes are the two books added together, and the footer's coverage line ends with "Schwab books, NYSE + Nasdaq combined, one snapshot a second, up to 15 levels per exchange observed" — never the whole market. Blank on sources without maker lists (Rithmic, replay); never inferred.
- **Pull/stack** (change of resting size at the price over the window, data clock): *net* — includes fills; *excluding executions* (approximate, MBP) — the net change plus the volume executed against that side at that price in the window. Sampled once per data-clock second.

## F11.04 — profiles

- Up to four user profiles, each its own column: kind *volume*, *delta* (buy − sell; unknown left out and shown "(?n)"), *bid* (sell-aggressor volume), *ask* (buy-aggressor volume) or *bid/ask*; scope *session* (ETH trading session), *RTH segment* (the session's overnight, regular and post-close parts each reset) or *since reset*. Each reset is independent: resetting one profile changes no other column and deletes no recorded event. The reset time (data clock, µs) is saved with the DOM; before the first reset a *since reset* profile starts at the session start.

## F11.05 — instrument context

- **Prior close**: the exchange settlement when its date is before the current trading date ("prior settlement 2026-10-09"); otherwise the last trade of the immediately previous session if the loaded tape holds it ("last trade of previous session 15:59:58"); otherwise none (stated). A settlement without a date or dated today is not used as a prior close.
- **Open**: the provider's session open when current, else the first trade of the session in the loaded data (labelled).
- Change columns show each row's change from the reference in ticks, price or percent (percent of the reference price; none for a reference ≤ 0). Treasuries (32nds display) show price units in 32nds, e.g. +0'01.5 ([R10](DEFINITIONS.md#td-treasury-change)); so does the context line.
- The context line: last, change vs prior close and open, session volume and trades (no side included, cancelled excluded), exchange volume when supplied.
- **Price limits** are not supplied by either feed: shown as "price limits: not supplied by the feed", never estimated.

## F11.06 — navigation and book state (docs/DEFINITIONS.md F11.06)

- **Follow** is on by default: with R rows, the ladder recentres on the last price when that price's row leaves the middle half (row index < ⌊R/4⌋ or ≥ R − ⌊R/4⌋ from the top). Wheel and drag scroll and turn follow off; C, double-click or Center turn it on and recentre; an instrument change resets.
- **Book state** (footer, rows greyed while rebuilding):
  - *rebuilding — update out of sequence*: a trade update arrived that does not continue the store's tape; everything after it is ignored until the next full snapshot.
  - *rebuilding — feed gap*: the hub counted a feed gap (GAP) for the market and waits for a new image (it drops MBP updates until then); it ends exactly when the image arrives (the hub's `ready` comes with the image's levels; `fix/server-residuals`). A browser on an older hub keeps the earlier approximation (first book update after the gap).
  - *rebuilding — order book*: MBO is rebuilding and is in use.
  - *stale*: no book or BBO update for more than 5 s of data clock while the market is open (CME family 17:00–16:00 exchange time, Sunday–Friday; EUREX 01:10–22:00; US stocks 04:00–20:00; no holiday calendar).
  - Deltas that reach the browser before its first snapshot are discarded.

## DOM catalog variants

- **Absorption**, **Stop Run**, sweeps and icebergs: the *Signals* column marks rows where the hub's detectors (server/desk/signals.mjs, our unvalidated rules) placed a signal within the last N seconds of data clock: A absorption, S stop run (a sweep that took out the session high/low), W other sweep, I iceberg; counts per row.
- **Big Trades**: aggressive orders (by aggressor order id, else the same source time and side — tapeflow `orderKey`, [R1](DEFINITIONS.md#td-order-grouping); cancelled prints left out; a no-side print is a trade of its own) of at least N contracts; the footer says which grouping was used; since the traded reset or in the last N minutes, at their volume-weighted price: count and largest per row, coloured buy / sell / unknown.
- **Book Speed**: book updates per second from the 250 ms heat columns, the last N seconds, smoothed over k columns; a gap of more than two columns breaks the line. The label shows the window's coverage (columns present, gaps, where the data starts; [R8](DEFINITIONS.md#td-book-speed-coverage)).
- **Spread Bid/Ask**: the inside spread in ticks sampled with the heat columns; a one-sided sample is a gap; current, minimum, maximum and mean of the window; optional EMA / SMA smoothing that restarts after a gap ([R9](DEFINITIONS.md#td-dom-spread-smoothing)).
- **CVD (DOM)**: cumulative buy − sell since the session or the CVD's own reset, unknown left out and shown "(?n)", sampled in buckets of N seconds; size filter per print or per aggressive order, minimum / maximum ([R7](DEFINITIONS.md#td-dom-cvd-filter)).
- **Cumulative Iceberg / Stop (E19)**: strip of the E19 ledger on the DOM's buckets ([R6](DEFINITIONS.md#td-dom-ice-stop)); iceberg unavailable without MBO.
- **POC Dynamic**, **Session Imbalance**, **Volume Swing**: columns `POC`, `S.Imb`, `V.Swing` — the chart definitions adapted to the ladder ([R3–R5](DEFINITIONS.md#td-dom-variants)); POC scope / value area and Volume Swing bar seconds / reversal in Catalog settings.
- **Keys** ([SHORTCUTS](SHORTCUTS.md)): C centre, R reset traded, ↑ ↓ PageUp PageDown scroll, B book source, V / K / P / I strips, X reset CVD, O settings, ? the list.
- **Delta Bar (DOM)**: delta of time bars of N seconds (its own settings, separate from the Deep Delta strip and from any chart).
- **VWAP + Envelopes**: the VWAP column (docs/STUDIES.md#vwap), unchanged.

## Version

`DOM_VERSION` 2 (October 22: Big Trades grouping by order id, treasury 32nds). `DOM_STUDIES_VERSION` 1 for `src/core/domstudies.mjs`. A change to any calculation above bumps the matching one.
