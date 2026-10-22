# Trade journal — rules (step 9a, October 21, 2026)

The journal reviews fills the user exports from a trading platform. It is analysis only: no account connection, no
orders, no automatic downloads. Code: `src/desk/journal.ts` (reading files, results), `src/desk/panels/journal-panel.ts`
(panel), `server/desk/journal-store.mjs` (saved journal), `src/core/executions.mjs` (fill identity). Every number the
panel shows follows the rules below; the worked examples at the end are the tests' expected values
(`tests/desk-journal-step9a.test.mjs`), derived by hand from these rules, not from the code.

<a id="presets"></a>
## Import formats (presets)

Kevin let Claude choose the formats (October 21). Each preset is a list of column names; matching ignores case, `_`
and any `(…)` in the header. The column names were chosen from the platforms' standard exports as Claude knows them;
no real export file was available in this session, so **the first real file from each platform must be checked in the
preview**, where any column can be re-mapped by hand. A preset never guesses a column it cannot find: the import is
refused until every required column (time, symbol, buy/sell, quantity, price) is mapped.

| Preset | Export it reads | Identity of a row | Notes |
|---|---|---|---|
| Rithmic R\|Trader Pro | Order history / completed orders grid exported to CSV: `Account, Status, Buy/Sell, Symbol, Exchange, Qty Filled, Avg Fill Price, Update Time, Order Number, Commission` | Order number (one row per order, average fill price) | Rows whose status is not filled/complete are listed as "not filled". A later export of the same order with a different filled quantity or price is a correction. Partial fills inside one order are not visible in this export. |
| NinjaTrader 8 | Executions grid export: `Instrument, Action, Quantity, Price, Time, ID, E/X, Position, Order ID, Name, Commission, Rate, Account, Connection` | Execution `ID` | `ES 12-26` becomes `ESZ6`; `Buy to cover` / `Sell short` read as buy / sell. |
| Tradovate | Fills export: `Fill ID, Order ID, Timestamp, Date, Contract, B/S, Quantity, Price, Commission, Fees, Account` | `Fill ID` | The trade-date column is not used when a timestamp exists. |
| Schwab thinkorswim | Account Statement CSV, section **Account Trade History**: `Exec Time, Spread, Side, Qty, Pos Effect, Symbol, Exp, Strike, Type, Price, Net Price, Order Type` | Content (no ids in this section) | Signed quantities; a blank time on an extra spread leg takes the time of the leg above. No commissions in this section: results are **before commissions**. Stock/ETF: multiplier 1 USD; equity option (`CALL`/`PUT`): symbol `ROOT YYYY-MM-DD STRIKE C/P`, multiplier 100 USD (the standard US contract; mini or adjusted options need the instrument table). Futures (`/ESZ26`) use the product table. |
| Generic CSV | Any CSV with one row per fill | Fill/execution id if a column has one, else content | The header row is the one of the first 20 that names the most required columns (title rows above it are skipped). |

Costs: the sum of the mapped commission and fee columns. A blank or unreadable cost cell means "not reported" for that
fill (never 0), and results that would need it are shown before commissions.

<a id="malformed"></a>
## Every row is accounted for

Each data row ends in exactly one of: **imported fill**, **not filled** (a status column says it did not fill) or
**problem** (shown with its line number, original text and reason, and not imported): time unreadable, time that does
not exist or occurs twice (below), buy/sell unreadable, side disagreeing with a signed quantity, quantity not positive,
price unreadable, symbol missing, too few columns, option expiry/strike unreadable. Nothing is dropped silently; the
preview shows the three counts before anything is saved.

<a id="time-zones"></a>
## Time zones and daylight saving

A time with `Z` or an offset is exact. Any other time is a wall-clock time in the zone chosen in the preview: this
computer's zone (default), UTC, or any IANA zone (e.g. `America/Chicago`, `America/New_York`, `Europe/Berlin`). A zone
named in a header (`Update Time (CDT)`, `Time (UTC)`) is pre-selected. Dates like `10/08/2026` are month/day by
default; day/month can be chosen.

- A time inside the spring-forward hour does not exist (e.g. 2026-03-08 02:30 in Chicago): **problem**, not imported.
- A time inside the fall-back hour occurs twice (e.g. 2026-11-01 01:30 in Chicago = 06:30 UTC or 07:30 UTC): by default
  a **problem**; the user may choose "earlier" or "later" for the whole file.
- Fill times are stored in UTC. Day results use each contract's exchange trading date (CME sessions opening at 17:00
  Chicago count toward the next day); instruments without a known exchange use this computer's calendar date.

<a id="fill-identity"></a>
## Fill identity, duplicates and corrections

Identity, strongest first: the platform's fill/execution id (per account); an order id from an order-level export; the
fill's content (time, symbol, side, quantity, price, account).

- **Duplicate**: same identity and same content as a fill already saved → skipped (re-importing a file adds nothing).
  Without ids, content matching counts copies: two identical fills inside one file are both kept, and a later file
  adds only copies beyond those already saved.
- **Correction**: same id, different content (price, quantity, time, side, symbol, commission) → the new row becomes the
  active fill; the earlier one is kept unchanged, marked superseded, and leaves every result.
- Without an id a changed row cannot be told apart from a new fill, so it is added (stated limit: use a preset with ids
  where the platform offers one).

<a id="provenance"></a>
## Original provenance

Each fill keeps its original row (file line and text) and its import id; these are never edited. Each import records
the file name, time, preset, zone, date order, mapping, header, counts and the SHA-256 of the original file, and the
file itself is archived write-once under `runtime/desk/journal-imports/<sha256>.csv`. The server checks that every fill's
original row is in the file sent with it. "Replace" starts the active journal again from one file; earlier import
records stay in the list marked replaced.

**Files over 8 MB** (hub2, F16.02) cannot travel in one desk message (the websocket refuses frames over 16 MB), so the
panel uploads the file's exact bytes first, in chunks of 4 MiB, up to **256 MiB** (larger files are refused with that
reason). Each chunk carries its byte offset and SHA-256 and must arrive in order; at the end the size and the whole
file's SHA-256 must equal what the panel declared, else nothing is kept. The fills are then saved with their line
numbers only, and the server reads each fill's original row from the uploaded file by the panel's own CSV rules
(UTF-8, byte-order mark dropped, `\n` or `\r\n` lines, a quoted field may span lines; rows joined by `\n`, first 2000
characters); a row sent that differs, or a line not in the file, refuses the save. The archive is the original byte
for byte and its import records the SHA-256 of those bytes (`chunked: true`; files of 8 MB or less keep the earlier
text path: SHA-256 of the text as UTF-8). An archive already present is never overwritten (re-importing sends
nothing). Server memory: one chunk and one running SHA-256 per upload, at most 4 uploads at once; the rows are read
by streaming. Unfinished uploads live in `journal-imports/.uploads/` and are removed on abort, on a failed check, and
after 10 minutes without a chunk (also after a desk restart); "delete everything" removes them. Limit: the fills
themselves still go in one save message (about 15 MB of fills, without their row text); larger is refused with the
reason (split the file).

<a id="instruments"></a>
## Multipliers and currencies

Order of precedence: the user's instrument table (exact symbol, then futures root) → what the preset states (thinkorswim
stocks and equity options) → the desk's product table. Unknown → the trade is listed with its points but withheld from
every money total. Amounts in different currencies are never added together.

<a id="matching"></a>
## Matching: trades, FIFO and average cost

- **Trades** in the list are flat-to-flat round trips per account and symbol (a reversing fill is split). A trade's
  result is (sells − buys) × multiplier, the same under every method. A trade's commission is the sum of its fills'
  commissions (a split fill's commission is shared by quantity).
- **Realized results by close** use the method chosen in the panel (a saved setting):
  - **FIFO**: a closing fill closes the oldest open lots first, at each lot's price.
  - **Average cost**: a closing fill closes against the running average price of the open position; adding to a
    position re-averages; closing does not change the average.
  Both give the same total over a flat-to-flat trade. They differ in how much is realized at a partial close (and so on
  which day) and in the cost basis of what is still open.
- **Day results**: a close counts on its trading day; each fill's commission is charged on its own trading day.
- **Unrealized**: (mark − cost basis) × open quantity × multiplier, with the cost basis of the chosen method. The mark is
  the desk's live last trade of that symbol when a live market of it is open, else a price the user enters; with no
  mark, unrealized is "—". Marks are labelled with their source.
- **Exposure**: after every fill, each symbol's net position (all accounts) and its notional (|position| × fill price ×
  multiplier); per currency, the largest sum over symbols of |position| × each symbol's latest fill price × multiplier.
- <a id="drawdown"></a>**Drawdown**: the largest fall from a running peak of cumulative results, starting at 0 at the
  first item. Shown for trades (in trade order) and for days (net, per currency).

<a id="fx"></a>
## FX: user-entered rates only

TradeDesk buys no FX data. Results stay in their own currency. To see a USD total the user enters a dated rate table
(USD per 1 unit of the currency, with an optional note). A day uses the rate with the latest date on or before it;
a later-dated rate is never used for an earlier day. A day/currency without such a rate is listed as missing and left
out of the USD total. Every USD figure is labelled "user-entered FX".

<a id="review"></a>
## Review: tags, notes, screenshots and replay links

A trade (by its id) can carry tags (≤ 20, ≤ 40 characters, duplicates ignoring case removed), a note (≤ 20,000
characters) and screenshots (PNG/JPEG/WebP, ≤ 6 MB each, ≤ 20 per trade; checked to be the image type they claim;
saved under `runtime/desk/journal-media/`). The trade list can be filtered by tag. **Replay** opens the desk's recording
of the trade's symbol from 2 minutes before entry to 2 minutes after exit (Rithmic recordings first, then Schwab;
simulated recordings are never offered for real fills); recorded days missing from that range are named. Trade ids are
derived from fill ids, so a review stays with its trade across re-imports; a correction to the trade's first fill gives
the trade a new id (the old review is kept and listed as not matching a current trade).

<a id="retention-and-privacy"></a>
## Retention and privacy

- **Local only.** The journal is kept under the desk's `runtime/desk/` folder on this PC (`journal.json`,
  `journal-imports/`, `journal-media/`), outside Git. Nothing is uploaded, synchronised or sent anywhere; the desk binds
  to 127.0.0.1.
- **Export** writes files the user saves (full JSON, trades CSV, days CSV); CSV text cells starting with `= + - @` get a
  leading apostrophe so a spreadsheet does not run them.
- **No automatic deletion.** Nothing in the journal expires.
- **User-controlled deletion with confirmation** (the user types DELETE): one screenshot, one trade's review, one
  import (its fills; a fill it corrected becomes active again; its archived file if no other import has it), or
  everything (journal file including analysis records, archived files and screenshots). Deletion cannot be undone;
  export first to keep a copy.

<a id="worked-examples"></a>
## Worked examples (hand-derived; the tests use these numbers)

**A — FIFO vs average cost, partial close across days (ESZ6, $50 per point, account A1, UTC days):**
Buy 2 @ 6500.00 (comm 4.20) 10-12 14:00; Buy 1 @ 6506.00 (2.10) 14:10; Sell 2 @ 6510.00 (4.20) 14:20; Sell 1 @ 6490.00 (2.10) 10-13 14:00.

| | FIFO | Average cost |
|---|---|---|
| Close 14:20 (2) | (6510 − 6500) × 2 = 20 pt = 1000.00 | average (2×6500 + 6506)/3 = 6502; (6510 − 6502) × 2 = 16 pt = 800.00 |
| Close 10-13 (1) | (6490 − 6506) = −16 pt = −800.00 | (6490 − 6502) = −12 pt = −600.00 |
| Day 10-12 net | 1000 − (4.20 + 2.10 + 4.20) = 989.50 | 800 − 10.50 = 789.50 |
| Day 10-13 net | −800 − 2.10 = −802.10 | −600 − 2.10 = −602.10 |
| Unrealized after 14:20 at mark 6508 | basis 6506: 2 × 50 = 100.00 | basis 6502: 6 × 50 = 300.00 |
| Day drawdown | 802.10 | 602.10 |

Round trip (both methods): sells 2×6510 + 6490 = 19510, buys 2×6500 + 6506 = 19506 → 4 pt = 200.00; commissions
12.60; net 187.40 = 989.50 − 802.10.

**B — short, partial cover, reversal (NQZ6, $20 per point, commission 1.00 per fill):** Sell 3 @ 24000; Buy 1 @ 23990;
Buy 4 @ 24010; Sell 2 @ 24020. Closes: +10 × 1 = 200.00; (24000 − 24010) × 2 = −400.00; +10 × 2 = 400.00; total 200.00.
Trades: short 3: 72000 − (23990 + 2 × 24010) = −10 pt = −200.00, commission 1 + 1 + 4 × 2/4 = 2.50 (half of the
reversing fill's 1.00), net −202.50; long 2: (24020 − 24010) × 2 = 20 pt = 400.00, commission 0.50 + 1 = 1.50, net
398.50. Exposure: largest position 3 (first fill), largest notional 3 × 24000 × 20 = 1,440,000 USD. Trade drawdown
(net): 202.50.

**C — FX (FDAXZ6, €25 per point, commission 2.00 per fill):** Buy 1 @ 20000 on 10-12, Sell 1 @ 20040 on 10-13 → day
10-12 net −2.00 EUR, day 10-13 1000 − 2 = 998.00 EUR. Rates: EUR 2026-10-12 = 1.10, EUR 2026-10-14 = 1.20. Day 10-12 →
−2.20 USD; day 10-13 uses the 10-12 rate (the 10-14 rate is later): 1097.80 USD; USD total 1095.60. Without the 10-12
rate both days are missing and the USD total is 0 with two days listed missing.

**D — time zones:** 2026-10-12 09:30 Chicago = 14:30 UTC; 2026-03-08 02:30 Chicago does not exist; 2026-11-01 01:30
Chicago = 06:30 UTC (earlier) or 07:30 UTC (later); 2026-10-25 02:30 Berlin = 00:30 or 01:30 UTC.

<a id="hypothetical"></a>
# Hypothetical scenarios and backtest book (step 9b, F16.04, October 21, 2026)

Written before the code. Code: `src/core/hypothetical.mjs` (shared by the panel and the store: scenario arithmetic,
backtest-export reading), `src/desk/journal.ts` (trade what-ifs, comparison), `src/desk/panels/journal-panel.ts`,
`server/desk/journal-store.mjs`. Tests: `tests/desk-journal-step9b.test.mjs` (worked examples E–G below).

**Everything here is hypothetical** and labelled so on every screen, saved record and export. Scenarios and imported
backtest books are saved in `journal.json` under `scenarios` and `backtests`, apart from `executions`. They never enter
round trips, the ledger, day results, unrealized, exposure, drawdown, the statistics, USD totals or the trades/days CSV.
Nothing is an order: there are no order limits, liquidation, copying or account changes.

<a id="scenario"></a>
## Reward/risk scenario

Inputs: entry *E*, stop *S*, target *T* (prices), quantity *Q* (> 0, default 1), fee per contract per side *F* (≥ 0;
blank = not included, figures are then **before commissions**), multiplier *M* and currency (journal instrument table →
desk product table; unknown → points and ticks only, money "—"), tick size when known.

- Side: long when *T* > *E*, short when *T* < *E*; *T* = *E* is refused; the stop must be on the other side of the entry
  (the same rule as the chart's reward/risk drawing, `rewardRisk` in `src/desk/chart/drawings.ts`).
- Per unit: risk = |*E* − *S*| points, reward = |*T* − *E*| points; ticks = points ÷ tick size; R:R = reward ÷ risk.
- Money: risk value = risk × *M* × *Q* + 2 × *F* × *Q*; reward value = reward × *M* × *Q* − 2 × *F* × *Q* (commissions make
  the loss larger and the win smaller). Net R:R = reward value ÷ risk value. Break-even win rate = risk value ÷ (risk
  value + reward value); when the reward value is ≤ 0 the scenario never breaks even (shown as such, no number).
- **What-if**: the dialog keeps the base scenario and recomputes each edit of *Q*, *S*, *T* or *F* by the same rule.
- **From the chart's drawing**: "Copy selected drawing" on a reward/risk drawing (or a drawings file) — points 1/2/3 are
  entry/stop/target at the file's prices; symbol and tick size come from the file. A copy holding several reward/risk
  drawings lists them to choose from; one without a target (2 points) is refused.
- A scenario can be saved (name, inputs, source) and deleted with confirmation; saved scenarios are recomputed on
  display from their inputs.

<a id="what-if"></a>
## What-if on a journal trade

Base: one real round trip (flat to flat). The hypothetical trade simplifies it to a single entry at the trade's average
entry price *A*ₑ and a single exit, same direction, quantity *Q′* (default: the contracts it traded per side,
`traded`). The real trade is always shown beside it, unchanged.

- Commission: the trade's commission × *Q′* ÷ traded (its rate per contract); unknown → before commissions.
- No stop/target: exit at the trade's average exit *A*ₓ. With *Q′* = traded the result equals the real result exactly.
- New stop *S′* and/or target *T′* (long: *S′* < *A*ₑ < *T′*; short mirrored; else refused). The price path from the entry
  time to the exit time decides:
  - Path sources, first available: (1) the prints of an open Rithmic or Schwab market, or a replay, of the same symbol
    whose trade tape covers the whole trade (exact, print by print; cancelled prints ignored; simulated markets and
    replays of simulated recordings never);
    (2) the lowest and highest price while the trade was open, entered by the user (one range, order unknown; it must
    include the entry and exit prices); (3) none → the
    stop/target outcome is **unknown** (the size what-if still shows).
  - Long: the stop is hit by a price ≤ *S′*, the target by a price ≥ *T′* (short: ≥ *S′*, ≤ *T′*). The first hit decides
    and exits exactly at *S′* or *T′* (no slippage — a real stop can fill worse; stated).
  - A user-entered range reaching both: order unknown → the result is a range [stop outcome, target outcome], never one
    number. Reaching only one: that outcome.
  - Neither before the exit time: exit at *A*ₓ.
- Result = (exit − *A*ₑ) × direction × *Q′* × *M* − commission′. With a stop: risk value = |*A*ₑ − *S′*| × *M* × *Q′* +
  commission′ and R multiple = result ÷ risk value.

<a id="backtest-import"></a>
## Backtest book (Pattern Builder export import)

Reads the Pattern Builder **Export report (JSON)** ([BACKTEST](BACKTEST.md#result-export-journal-import-format-step-9b--f1604)).

- `format` "tradedesk.backtest-result" with `formatVersion` 1 → read. A higher `formatVersion` → refused ("newer than
  this desk reads"); the format with a missing or non-whole version → refused. No `format` and `kind` "TradeDesk pattern
  report" → the report exported before step 7a (**version 0**): imported with its no-cost results; costed results "not
  in file". Anything else (the hits CSV, other JSON, unreadable text) → refused with the reason. A version-1 file saying
  `hypothetical: false` → refused (inconsistent).
- Each hit becomes one hypothetical trade: signal time (UTC), sample, entry and exit prices, no-cost ticks and no-cost
  value per contract, and the costed part (status, reason, quantity, filled, entry/exit fill, net ticks, fees, value).
  A hit with an unreadable time or price is listed as a problem with its index and not imported; imported + problems =
  hits.
- Money is in the book's `instrument.currency`. No currency, or a value of null, → that amount is withheld (counted,
  never 0). Different currencies are never added.
- Partial fills (cost model): the costed value is for the filled quantity, as exported; counted as partial and shown
  as filled/quantity. Not filled → no costed trade (counted). Unknown → left out (counted).
- **Duplicates**: a book's identity is the SHA-256 of its content (rule id, revision and definition, market, symbol, bars,
  settings, instrument and hits; not `generatedAt` or the run time). Importing the same run again — the same file or a
  re-export of it — is refused and nothing is saved. Another run of the same rule is a separate book.
- **Overlap**: in comparisons a signal time present in several books with the same rule key (rule id or name, market,
  bars, direction, exit bars) counts once, from the most recently imported book.
- Saved under `backtests` (≤ 100 books, ≤ 5000 hits each) with the file name, its SHA-256 and the import time; deleted
  with confirmation (type DELETE); "delete everything" removes them with the journal.
- Records sent with **Send to journal** (analysis records) now also keep `hypothetical`, the cost settings and the
  costed results summary — and, since hub2, every hit's costed part (next section).

<a id="analysis-costed"></a>
## Costed part of an analysis record (hub2, F15.05)

**Send to journal** keeps the Pattern Builder's costed result beside the no-cost one, all hypothetical (never fills,
never in P&L or any result): the cost settings (quantity, fee per contract/share per side, slippage ticks per fill,
touch or trade-through, delay in bars), the tick value, the costed summary per sample (counts filled / partial / not
filled / unknown with reasons; net ticks per unit; value and fees in the record's currency; held-out split when run),
and for each hit its costed part: status, reason, quantity, filled, fills (bar start in UTC µs, quantity), entry and
exit fill in ticks, gross and net ticks, fees, value, MFE/MAE. A partial fill keeps the filled quantity and its value
uses it (docs/BACKTEST.md). The store refuses a hit whose status disagrees with its filled quantity (filled = quantity,
partial between, not filled/unknown 0) or whose fills do not add up. Records saved before hub2 (summary only) and
before step 7a (no costs) still read; their missing parts are shown as not in the record. The panel's analysis row
shows, labelled **hypothetical**: the settings, "Costed: N filled, P partial, U not filled, K unknown · …", the
out-of-sample costed line and the costed hits (time, no-cost ticks, status, fill prices, net ticks, fees, value).
Worked example (docs/BACKTEST.md's, bar 3 100–104 with 1 at 100; quantity 5, fee 2.00, slippage 1, touch, ES):
partial 3 of 5, fills 2 + 1, 25.25 → 25.75, net 1.68 ticks, fees 12.00 USD, value 2 × 12.50 × 3 − 12 = 63.00 USD;
no-cost +4 ticks (`tests/desk-journal-hub2.test.mjs`).

<a id="comparison"></a>
## Hypothetical vs real

Per currency, never across currencies; three groupings:

- **Rule**: a real round trip belongs to a rule when one of its tags equals the rule name or `rule:<name>` (ignoring case).
  Real trades with no such tag form "(no rule tag)".
- **Day**: the exchange trading date (CME sessions opening 17:00 Chicago count toward the next day). Real trades count on
  the day of their exit; hypothetical trades on the day of their signal time (the export has no exit time).
- **Instrument**: the symbol (real trade symbol = book symbol, e.g. ESZ6).

Columns: real trades and real result (net when every commission in the row is known, else before commissions, marked);
hypothetical costed trades (filled + partial) and costed value, with not-filled and unknown counts; hypothetical
no-cost hits and no-cost value per contract (a separate column, never mixed with costed); difference real − costed
when both exist.

<a id="worked-examples-9b"></a>
## Worked examples (hand-derived; the step 9b tests use these numbers)

**E — scenario (ES, $50 per point, tick 0.25):** *E* 6500, *S* 6495, *T* 6512.50, *Q* 2, *F* 2.10. Long; risk 5 pt =
20 ticks, reward 12.5 pt = 50 ticks, R:R 2.5. Risk value 5 × 50 × 2 + 2 × 2.10 × 2 = 508.40; reward value 1250 − 8.40 =
1241.60; net R:R 1241.60 ÷ 508.40 = 2.442171518…; break-even 508.40 ÷ 1750.00 = 0.290514285…. Without *F*: 500.00 /
1250.00, net R:R 2.5, break-even 0.285714…. Short *E* 6500, *S* 6505, *T* 6490: risk 5, reward 10, R:R 2. Refused:
*T* = *E*; long with *S* ≥ *E*. *Q* 1, *F* 700: reward value 625 − 1400 < 0 → never breaks even.

**F — what-if (ESZ6 long):** Buy 2 @ 6500 (4.20) 14:00:00, Sell 2 @ 6510 (4.20) 14:20:00 UTC. Real: 1000 − 8.40 = 991.60.
- *Q′* 3: 1500 − 12.60 = 1487.40. *Q′* 2, no stop/target: 991.60 (equals real).
- Prints 14:00 6500, 14:05 6497, 14:10 6494.75, 14:15 6508, 14:20 6510. *S′* 6495: hit at 14:10 → −500 − 8.40 = −508.40;
  risk value 508.40; R −1. *S′* 6494.50 + *T′* 6508: stop not hit, target at 14:15 → 800 − 8.40 = 791.60; risk value
  5.5 × 100 + 8.40 = 558.40; R 1.417621776…. *T′* 6512 alone: not hit → 991.60.
- Entered range lowest 6494.75 / highest 6510: *S′* 6495 + *T′* 6508 → range [−508.40, 791.60], order unknown; *S′* 6494 +
  *T′* 6508 → 791.60.
- Short NQZ6 ($20): Sell 1 @ 24000, Buy 1 @ 23990, commission 1.00 per fill; prints 24003, 23995, 23990; *S′* 24002 →
  (24000 − 24002) × 20 − 2 = −42.00.
- Tape starting after the entry → unknown. Long *S′* 6500 (= *A*ₑ) → refused. A range with highest 6509 (below the exit)
  → refused.

**G — backtest book vs real (rule "Delta push", rithmic|CME:ESZ6, $50, tick value 12.50, costs quantity 2, fee 2.00, slippage 1):**

| Hit (UTC) | Entry → exit | No-cost | Costed |
|---|---|---|---|
| 10-12 14:00 | 6500.00 → 6502.00 | 8 ticks, 100.00 | filled 2: 6500.25 → 6501.75, 6 ticks gross, fees 8.00, value 6 × 12.50 × 2 − 8 = 142.00 |
| 10-12 15:00 | 6510.00 → 6508.00 | −8 ticks, −100.00 | partial 1 of 2: 6510.25 → 6507.75, −10 ticks, fees 4.00, value −125 − 4 = −129.00 |
| 10-13 14:00 | 6520.00 → 6521.00 | 4 ticks, 50.00 | not filled (not reached) |
| 10-13 15:00 | 6530.00 → 6530.00 | 0 ticks, 0.00 | unknown (volume at the price unknown) |

Real ESZ6 trades: Buy 2 @ 6500 10-12 14:01, Sell 2 @ 6503 14:10, commission 4.20 per fill, tagged "delta push" → 300 −
8.40 = 291.60; Buy 1 @ 6520 10-13 14:05, Sell 1 @ 6518 14:30, 2.10 per fill, untagged → −104.20.

- Rule "Delta push" (USD): real 1 trade 291.60; costed 2 trades 13.00 (1 not filled, 1 unknown); no-cost 4 hits 50.00;
  difference 278.60. "(no rule tag)": real 1 trade −104.20.
- Day 2026-10-12: real 291.60 (1); costed 13.00 (2); no-cost 0.00 (2). Day 2026-10-13: real −104.20 (1); costed 0 trades;
  no-cost 50.00 (2).
- Instrument ESZ6: real 2 trades 187.40; costed 13.00 (2); no-cost 50.00 (4).
- The same report re-exported (new `generatedAt`) → refused as a duplicate. The pre-7a report of the first two hits →
  version 0, no-cost 0.00 over 2 hits, costed "not in file". `formatVersion` 2 → refused. A FDAX (EUR) book beside
  USD real trades → separate EUR and USD rows. A book without a currency → values withheld, 4 hits counted.
