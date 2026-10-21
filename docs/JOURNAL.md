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
file itself is archived write-once under `runtime/desk/journal-imports/<sha256>.csv` (files over 8 MB are not archived;
their rows are still kept with each fill). The server checks that every fill's original row is in the file sent with
it. "Replace" starts the active journal again from one file; earlier import records stay in the list marked replaced.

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
