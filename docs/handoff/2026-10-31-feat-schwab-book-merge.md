# Schwab books: NYSE + Nasdaq added together, market makers kept and shown — October 31, 2026 (`feat/schwab-book-merge`)

**STATUS: IMPLEMENTED, focused checks below; NOT merged, NOT installed — this change touches live market data and the recording format, so the deployment decision is Kevin's.** PROJECT row **F20.06** ("Schwab Level 2 books combined", MISSING until this PR merges; acceptance-matrix row F20.06). Built from the official Schwab streamer documentation (`docs/SCHWAB_TRADER_API_REFERENCE.md` §11.13) and the desk's own October 30 recordings, after the [research of October 31](2026-10-31-schwab-book-research.md). Kevin's direction: "record and display all that we can … 100 % fully utilize this Schwab API stuff the best way we can."

## 1. What happened, in plain words

Schwab sends the desk two separate order books for every watched stock: the NYSE book and the Nasdaq book. Each one is a picture, taken about once a second, of the orders resting on that one exchange — up to 15 price levels per side, and for every level the list of market makers (the firms quoting there) with each firm's shares.

Until now the desk kept only whichever book arrived first and threw the other one away; for SPY that was the thin one (the second level sat $1.73 away from the top), which is why SPY's DOM looked empty. It also threw away the market-maker lists.

Now:

- **The two books are added together.** At each price the desk adds the NYSE shares and the Nasdaq shares, and adds the quote counts. So SPY's ladder shows both exchanges at once, in one combined picture a second. If one exchange goes quiet for more than 15 seconds its old picture is dropped from the total until it sends again (Schwab sends a picture about every second, so 15 s means "really stopped", not "quiet"); if both go quiet the book is shown empty rather than frozen, and a reconnection starts from a clean slate.
- **Everything Schwab sends is kept in the recording.** Every level now records its market makers (which exchange, the firm's id, its shares, the time of its quote), and each recorded picture says which exchanges were in it. Old recordings replay exactly as before (checked by comparing the engine's state with and without the new detail), and nothing in the replay engine changed, so no saved replay keyframe has to be rebuilt.
- **The DOM shows it.** The Bid and Ask columns are the combined shares; *#Ord* is the number of quotes across both exchanges; a new *MMs* column names the biggest two makers at each level with their shares ("NSDQ 300 · ARCA 250 +2"); hovering a row lists every quote with its exchange and quote time. The DOM footer, the chart's source badge and the Instrument capabilities row all say the same sentence: **"Schwab books, NYSE + Nasdaq combined, one snapshot a second, up to 15 levels per exchange observed"** — never implying the whole market.
- **The facts say what is arriving.** The Schwab source now reports, per symbol, which exchange is delivering, how many pictures it has sent, how far apart they come, and how many levels the last one had ("Nasdaq delivering (8+9 levels, one every 1.0 s) · NYSE stale (…)"). The TraderBot snapshot API's book section lists the makers behind each large level and the exchanges in the image.

**What it costs (section 5):** the recording grows. Measured on Friday's real data, the book part of a symbol's day grows from about 1 MB to roughly 6–10 MB with the maker lists, and up to about 11–19 MB when both exchanges are in the picture — for the seven stocks watched on Friday that is roughly **+1 to +1.5 GB a month** on disk. Kevin decides whether that is worth it.

## 2. Changes

| File | Change |
|---|---|
| `server/desk/schwab.mjs` | `bookSnapshot` keeps sub-field 3 (the makers: id, size, quote time), largest first. New `mergeBooks` (pure): per-venue latest snapshots → one image, sizes and counts summed per price, makers tagged with their venue (`Q` Nasdaq, `N` NYSE), a venue older than `BOOK_STALE_MS` (15 s) left out. `book()` keeps per-venue state per symbol and emits the merged `QI` on every arrival (levels `[price, size, count, 0, makers]`, field 6 the venues with snapshot times, µs). One merged image a second per symbol (`bookCoalesceMs`; a second venue's snapshot inside the second goes out at its end). Facts `books[symbol][venue]` and `bookStaleMs`; a 5 s tick (`bookTickMs`) empties the book once when every venue is stale and refreshes the facts (states at once, rates every `bookFactsMs` = 30 s); `resetBooks()` on stream close and stop. `unsub` clears the state. Options `bookStaleMs`, `bookFactsMs`, `bookTickMs`, `bookCoalesceMs` for tests. |
| `server/desk/book-makers.mjs` (new) | `BookMakers`: the hub's per-live-market table of the latest image's maker lists, ticked on the market's grid — kept beside the Market, never inside it. `note` (from `applyLine`), `payload` (snapshot), `take` (once per change, `null` when cleared), `clear` (source ended), `forget` (market removed). |
| `server/desk/service.mjs` | Creates the table; `applyLine` feeds it on `QI`; the snapshot message carries `makers`; the flush adds `makers` to the tick that carries the image's levels; a source stop clears it; `removeInstrument` forgets it. |
| `server/desk/snapshot.mjs` | Book section: each large level gets `makers` (at most `LIMITS.bookMakers` = 10, largest first; null on other sources), plus `venues`, `makersPerLevel`, `makersMeaning`. |
| `src/core/capabilities.mjs` | `SCHWAB_BOOK_LABEL`, `SCHWAB_BOOK_VENUES`, `schwabBookVenueText`; the Schwab depth texts say "NYSE and Nasdaq books, added together … not the whole market" and, once connected, the venues' delivery from the facts. |
| `src/desk/instrument-info.ts` | `observedFor` passes `books` (this symbol's venue facts) to the matrix. |
| `src/desk/makers.ts` (new) | `decodeMakers`, `makersText` (cell), `makersHover` (row hover), `venueName`. |
| `src/desk/store.ts` | `makers` held from the snapshot and from ticks (absent = unchanged, null = cleared). |
| `src/desk/dom.ts` | The footer's coverage line ends with the book label on a Schwab market. |
| `src/desk/panels/dom-panel.ts` | *MMs* column (`makers`, off by default; in the columns menu), row hover with the full list, *#Ord* definition names Schwab quotes. |
| `src/desk/panels/chart-panel.ts` | Badge `LIVE L1 · SCHWAB · BOOKS NYSE+NASDAQ`, hover with the full sentence (the heatmap is drawn from the merged book). |
| `docs/LIVE_PROTOCOL.md` | `QI` row; new section [Schwab books](../LIVE_PROTOCOL.md#schwab-books) (line shape, merge rule, staleness, facts, labels, cost). `docs/ADAPTERS.md` (line list), `docs/SNAPSHOT_API.md` (book section fields), `docs/DOM.md` (MMs column), `docs/REFERENCE.md` (Schwab depth cell, which still said "TradeDesk does not subscribe"). |
| `tests/desk-schwab-capabilities.test.mjs` | The venue test replaced by three: snapshot parsing with makers (array and object forms, a maker without an id dropped); `mergeBooks` hand-worked (overlapping and disjoint prices, counts summed, makers ordered and tagged, the stale venue left out at 15,001 ms and kept at 15,000 ms, a custom window); the source end to end (one venue, then both, then a 20 s gap drops the silent one; the exact `QI` lines; the Market's sizes and counts; the facts; old-format line → identical `stateDigest`, same book-event code, the adapter checker accepts the line, 7 fields; the capability sentence; unsubscribe clears the facts). |
| `tests/desk-schwab-book-makers.test.mjs` (new) | Hub: the side table, the snapshot message, the tick (makers once, with the levels), the snapshot API's book section (makers, venues, the 10-per-level bound, null on a Rithmic market), an old-format image clearing the detail, the table on its own. Store: decode, absent vs null, cell and hover wording. DOM ladder through the real panel on the fake DOM: MMs cells, #Ord, footer sentence, row hover texts, header hover, blank on a store without lists. |

Not changed: `server/desk/market.mjs`, `src/core/book.mjs`, the replay engine and its version (19), the recorder, the keyframes, `book-warmup.mjs`, `book-events.mjs`, `adapters.mjs` (they all read fields 0–3 of a level and ignore the rest — verified by tests, not assumed).

## 3. Checks actually run (offline, in the worktree; the live desk untouched)

- `npx tsc --noEmit`: clean.
- `node --test tests/desk-schwab-capabilities.test.mjs`: 13/13 (the three book tests above among them, including the coalescing window, the empty image from the tick, the reconnect reset and the smoothed-interval restart).
- `node --test tests/desk-schwab-book-makers.test.mjs`: 3/3 (including the venues-only image and the three footer wordings).
- Related: `desk-snapshot-read-model`, `desk-snapshot-route`, `desk-dom-step6b`, `desk-residuals-tape-dom2`, `desk-look-defects`, `desk-replay-engine-lock` (the engine fingerprint unchanged: v19 stays), `desk-replay-book-warmup`, `desk-book-warmup-chain`: 109/109.
- The full local gate (`node scripts/ci/local-gate.mjs`) on the exact head: posted on the PR.
- The recording-cost measurement (section 5) on `runtime\live-store\2026-10-30\schwab\` (read-only; scratch script, not kept in the repository — method described below so it can be repeated).
- **Not run live** (Saturday: Schwab sends no book snapshots outside market hours). The first live look is Monday's open — desk checklist in section 7.

## 4. Decisions made while building (for Kevin to confirm or change)

- **Added together, not "keep the denser venue".** The research offered both; adding is what "the biggest picture" means, and a venue that stops is dropped after 15 s so a dead picture never inflates the total. A firm quoting on both exchanges counts twice in *#Ord* because it has two quotes (the MMs hover shows both, each with its exchange).
- **15 seconds** is the staleness window (`BOOK_STALE_MS`): Schwab's pictures come about one a second; the longest gap seen on Friday was 4 s on SPY / QQQ / META and 12 s on the thin penny stock NCPL. One constant, documented, with a test at the boundary. When every exchange of a symbol is that silent, a 5-second tick empties the book once (an empty image), so the ladder says "book empty" instead of showing a dead picture (the independent review's point: before the fix the last picture stayed forever); the next snapshot refills it.
- **One combined picture a second per symbol** (`bookCoalesceMs`, 1,000 ms; the review's finding 1). Each exchange sends about once a second, so emitting on every arrival would write two lines a second and double the recording again; instead the first arrival after a quiet second goes out at once and a second exchange's snapshot inside that second waits for its end and goes out merged. Nothing is dropped — the picture that goes out holds both exchanges' latest snapshots — but one exchange's snapshot can be shown up to a second later than it arrived (Schwab's own throttle is a second). Kevin can trade this for the two-lines-a-second version if the extra second matters more than the disk.
- **A reconnect starts over** (Codex's finding): when the streamer connection ends, every exchange's remembered snapshot is dropped and the book is emptied, so a snapshot from the old connection is never added to the new connection's first picture.
- **The replay engine is untouched** (no keyframe rebuild, no version bump): the maker names are display detail, held by the hub beside the market. Consequence: a replay shows the merged sizes and counts but not the maker names (section 6). Carrying them through the engine is one engine-version change later, when the next engine change happens anyway.
- **The MMs column is off by default** (added from the DOM's columns menu): on futures and replays it would be blank.
- **Venue codes `Q` and `N`** (the SIP participant letters for Nasdaq and NYSE) in the recording, so a future chart that joins Alpaca's prints (which carry the same exchange letters in field 16) with Schwab's book speaks one language.

## 5. Recording cost — measured on October 30's real recordings

Method: every recorded `QI` line of the day (one venue, 4-field levels) was rebuilt as the line the new code would write: (a) as recorded; (b) the same levels with maker rows — one row per maker counted in the recorded level (sub-field 2 is already recorded), each `[venue, 4-letter id, shares, quote time µs]` with random ids and random quote times inside the snapshot second (the worst case for compression: real ids and times repeat from one second to the next and compress better); (c) both venues, the second approximated by the same book one tick away with the same maker counts (the upper bound: two 15-level books merge into at most 30 levels per side). Each variant was gzip-compressed the way the recorder stores it.

| Symbol | Snapshots on Oct 30 | Makers per level (recorded counts) | Book bytes per day, compressed — today | with maker lists (one venue) | both venues with maker lists (upper bound) | Whole day file today |
|---|---|---|---|---|---|---|
| SPY | 39,286 | 1.0 | 0.81 MB | 5.64 MB (× 7.0) | 11.24 MB (× 13.9) | 4.05 MB |
| QQQ | 50,627 | 1.9 | 1.69 MB | 9.73 MB (× 5.8) | 18.68 MB (× 11.1) | 5.11 MB |
| META | 35,483 | 1.2 | 0.92 MB | 6.71 MB (× 7.3) | 13.33 MB (× 14.4) | 3.59 MB |
| NCPL | 21,510 | 1.7 | 0.37 MB | 4.14 MB (× 11.2) | 7.95 MB (× 21.6) | 2.04 MB |

The table counts **one line a second per symbol**, which the coalescing rule (section 4) guarantees: each exchange sends about once a second, so without it two exchanges would write two lines a second and every figure in the two-venue column would double again (the independent review caught this; the first draft of this section had assumed one line a second without the rule that makes it so). Uncompressed, a line grows from about 250–380 bytes to about 1.1–1.3 KB with makers and about 2.1–2.5 KB with both venues — 1–2.5 KB a second per symbol through the hub and the recorder: no measurable CPU or memory effect expected (the hub already handles thousands of futures lines a second).

**Per day and per month.** For these four symbols the day's files would grow from 14.8 MB to at most about 62 MB (+47 MB a day); with the seven symbols watched on Friday (the other three are small) roughly **+50 to +75 MB a trading day, +1.0 to +1.5 GB a month** at the upper bound; the realistic figure is lower (real maker ids and quote times repeat). Today's whole Schwab folder for October 30 is about 17 MB; the futures recordings are far larger than either. The cost is disk only; it is Kevin's call whether to keep the maker lists (the merge alone, without the lists, costs about twice today's book bytes — the levels double, nothing else — at one line a second).

## 6. Limits (stated, not hidden)

- Not seen live yet: the merge, the makers and the labels were exercised offline through the real line path and the real DOM panel code; the first live look is Monday.
- A replay market shows the merged sizes and quote counts, not the maker names (the engine does not carry them; see section 4).
- The venue facts refresh every 30 s while books flow and at once when a venue first delivers or changes state (checked on every arrival and by the 5 s tick); between refreshes the snapshot count on screen is up to 30 s old.
- One exchange's snapshot can be shown up to a second after it arrived (the one-picture-a-second rule, section 4).
- Which exchange is a stock's primary listing is not recorded; the facts show each venue's level count, which tells the thin one apart.
- The snapshot API lists at most 10 makers per level (bounded response); the DOM hover lists them all. The hover's share total is the sum of the quotes listed (a quote without an id or size is left out), which can be below the level's size.
- The merge keys levels by the exact price Schwab sends for each venue; both venues quote the same price grid (cents), so no level is split by rounding. On the desk's 0.01 grid two sub-penny prices would land on one row (last one wins, as before this change for any source); Friday's recordings have no sub-penny level (NCPL quotes at $2.28 in cents) — a stock under $1 would need a finer grid, which is a US-tick question, not a merge one.
- The chart badge adds "BOOKS NYSE+NASDAQ" only while the account's level-2 fact is true; before Schwab connects it reads "LIVE L1 · SCHWAB". A replay of a Schwab recording labels its book "as recorded: exchange snapshots (NYSE and/or Nasdaq)", since the replay carries no venues; a live market before its first image says "no image on this connection yet".

## 6a. Reviews and how each finding was resolved

- **Codex (automatic, on 26d972f), two P2 findings:** (1) the book was never emptied when every venue stopped sending → the 5 s tick now emits one empty image (section 4; tested); (2) per-venue snapshots survived a streamer reconnect → `resetBooks()` on close and stop drops them and empties the book (tested: the new connection's first NYSE snapshot stands alone).
- **Independent review (fresh reviewer, on 26d972f): no blockers.** Should-fix: (1) the cost table assumed one line a second while the code emitted one per arrival from either venue → the coalescing rule makes one line a second true, and section 5 says so; (2) the DOM footer claimed "NYSE + Nasdaq combined" on replays of one-venue recordings → the footer now needs the image's venues and otherwise says "as recorded"; (3) the chart badge claimed the books for every Schwab market → gated on the level-2 fact; (4) an image whose levels list no makers lost its venues in the hub table → the venues are kept whenever field 6 is present. Nits: the smoothed interval no longer absorbs a silence past the staleness window; `stop()` clears the venue state; the hover says "shares quoted by N market makers"; a test assertion that could not fail now checks the real feature-row shape; the tick path is tested; the sub-penny note above.
- **Delta review of b7679c1 (fresh reviewer): no blockers.** Should-fix, both applied in 68872da: an arrival landing exactly as the coalescing timer came due could send the same image twice (the immediate path now cancels the pending timer); the "as recorded" footer also showed on a live market before its first image (now "no image on this connection yet"; replay markets are told apart by their id). Nits applied: a record a closing socket delivers after `stop()` no longer revives a book; the capability row no longer says "snapshots arriving" when no venue has delivered on the connection.
- **Delta review of 68872da (fresh reviewer): no blockers, no should-fix.** Two nits applied in the commit after it: the capability row's fallback no longer says "a book is shown" (after a reconnect the ladder is empty until the first snapshot; it now reads "no venue has delivered on this connection yet"), and this review record sits here rather than under Limits.

## 7. Opportunities noticed (raised, not built — Kevin's call)

1. **`OPTIONS_BOOK`** (official §11.13: the same service shape for option contracts; the desk never subscribes it; already noted under the F20 section of PROJECT as "for later, not a row"). The gamma subset already streams level-1 for the near-ATM contracts (`LEVELONE_OPTIONS`); their books would give per-strike resting size and makers — a depth picture of the strikes behind the GEX levels. The `mergeBooks` / `BookMakers` path built here takes any book service, so the cost of trying it is small; a live sample should be measured first (its snapshot rate and level count are unknown), as PROJECT says.
2. **Maker names in replay:** carry the lists through the engine (one engine-version bump, keyframes rebuilt once) — best bundled with the next engine change.
3. **Maker behaviour studies (TradeDesk's own definitions):** with maker ids per level every second, "who pulls first" (a maker's shares vanishing before a move), maker persistence at a level, and exchange share of the book over the day are new, explainable studies that no vendor product shows from this data — candidates for the Differentiation list.
4. **The two-line stock chart** (Alpaca prints + Schwab book on one market) is Kevin's separate item; the venue letters chosen here (`Q`, `N`) match Alpaca's exchange codes so that chart can relate a print's exchange to the quotes behind the level.
5. **Schwab's screener services** (`SCREENER_EQUITY`, `SCREENER_OPTION`, §11.16) stream the movers the desk polls once a minute today; and `ACCT_ACTIVITY` (§11.17) is account data the desk must never touch (standing rule) — listed only to say the streamer document has been read to the end.

## 8. Desk checklist (Monday, market hours; read-only unless Kevin installs)

Before install nothing changes on the live desk. After Kevin's decision and the guarded install:

1. Instrument capabilities row for SPY: "Schwab books, NYSE + Nasdaq combined …: Nasdaq delivering (… one every 1.0 s) · NYSE delivering (…)".
2. SPY DOM: footer ends with the book sentence; Bid/Ask sizes near the top no longer empty; *#Ord* and *MMs* columns show quotes; hover a row → the list with exchanges and times.
3. Chart badge `LIVE L1 · SCHWAB · BOOKS NYSE+NASDAQ`; the heatmap draws the merged book.
4. `GET /api/desk/snapshot?market=schwab%7CUS%3ASPY`: book levels carry `makers`, `venues` names both with recent times.
5. Recording: a `QI` line in `runtime\live-store\<day>\schwab\US_SPY\` has 7 fields and 5-element levels; the day's file size against section 5.
6. Server log: no new `[desk] schwab` warnings; hub heap and the recorder's failure count unchanged.
