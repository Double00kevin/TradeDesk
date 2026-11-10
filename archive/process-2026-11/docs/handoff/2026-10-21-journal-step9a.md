# Journal step 9a — F16.01, F16.02, F16.03, F16.05 (branch `feat/journal-step9a`, October 21, 2026)

Cloud session, offline only (no desk, provider, credential or account action; no data spending). Based on `main` at
c2279fa. Rules first: [docs/JOURNAL.md](../JOURNAL.md) (formats, identity, time zones, matching, FX, review,
retention/privacy and the hand-worked examples the tests use). F16.04 waits for step 7a's export format (wave 2).

## Visible outcome

- **Import (F16.01).** "Import fills…" opens a preview before anything is saved: platform preset (Rithmic R|Trader Pro
  order history, NinjaTrader 8 executions, Tradovate fills, Schwab thinkorswim Account Trade History, generic), time
  zone (detected from the header, this computer, UTC or any IANA zone), day/month order, what to do with fall-back
  hour times, merge/replace, and a column-mapping grid (any column can be re-mapped by hand). The preview shows the
  header line, rows → fills / not filled / problems (each problem with its line, reason and original row), what the
  import will add / skip as duplicates / correct, and the first parsed fills. Fill identity: platform fill id → order
  id (order-level exports) → content; a changed row with the same id is a correction that supersedes, never edits.
- **Review (F16.02).** Each trade has Review (tags, note, screenshots, original rows with file/line/SHA-256, corrections)
  and Replay (opens the Rithmic/Schwab recording of the symbol from 2 min before entry to 2 min after exit, green link
  group; never a simulated recording). Tag filter in the toolbar. Imports list shows how each file was read; the
  original file is archived write-once by SHA-256.
- **Results (F16.03).** FIFO / average-cost selector (saved); realized, unrealized (live last trade of a Rithmic/Schwab
  market, else an entered mark; source shown), open positions with basis, day results by trading date, day drawdown,
  trade drawdown, largest exposure; instrument table (multiplier/currency) and a user-entered dated FX table with USD
  totals labelled "user-entered FX".
- **Export and privacy (F16.05).** Export everything (JSON), trades CSV, days CSV (spreadsheet-formula guard). "Privacy &
  delete…" states the policy (local only, nothing uploaded, no automatic deletion) and deletes everything; one import
  and one trade's review/screenshot can be deleted too. Every deletion needs the word DELETE (checked by the server too).

## Changes

| File | Change |
|---|---|
| `docs/JOURNAL.md` | New: the rules and worked examples A–D. |
| `src/desk/journal.ts` | Presets, `previewImport` (line-numbered CSV records, section reading, header search, mapping, malformed-row reports), DST-aware `parseTimeDetailed`/`wallToUtc`, `instrumentFor`, `ledger` (FIFO/average), `unrealized`, `dailyResults`, `drawdown`, FX (`validFx`, `fxRate`, `daysInUsd`), `parseTags`, `replayLink`, CSV/JSON export. `roundTrips` now skips superseded fills, gives each trade an id from its first fill and takes the instrument table. Blank number cells are now unreadable (a blank price used to read as 0). Existing exports unchanged otherwise. |
| `src/core/executions.mjs` | Added `fillIdentity`, `fillContent`, `mergeFills` (journal-only module; `mergeExecutions` unchanged). |
| `server/desk/journal-store.mjs` | Journal v3: fill ids (stable ids for older fills on read), provenance check of each fill's original row against the file, write-once archive, import records, corrections, reviews, screenshots (type-checked, ≤ 6 MB), settings, confirmed deletion, `journalRequest` routes, `PRIVACY`. |
| `server/desk/service.mjs` | The four journal cases replaced by one case list handing every `journal-*` op to `journalRequest` (one import line, one block; history path untouched). |
| `src/desk/panels/journal-panel.ts` | Import preview/mapping dialog, review/settings/privacy dialogs, risk/day/open/imports sections, method and tag selectors, export menu. |
| `tests/desk-journal-step9a.test.mjs` | New: 18 tests (below). Existing tests unchanged. |

## Checks actually run (cloud container, Linux, Node 22.22)

- `npm run typecheck`: 0 errors. `npm run build`: built (existing chunk-size warning only).
- `node --test tests/desk-journal-step9a.test.mjs`: 18/18 pass. Expected values are examples A–D of JOURNAL.md, worked by
  hand: FIFO 1000/−800 vs average 800/−600, day nets 989.50/−802.10 vs 789.50/−602.10, unrealized 100 vs 300 at 6508,
  trade 200 gross/187.40 net; example B reversal (−202.50/398.50, exposure 1,440,000); example C FX (−2.20, 1097.80,
  total 1095.60; a later-dated rate never used); example D DST gap/ambiguity in Chicago and Berlin. Also: each preset
  on a sample file, malformed rows with line numbers, hand mapping, duplicate re-import, NinjaTrader and Rithmic
  (order-level partial → complete) corrections, tampered provenance refused with the file unchanged, archive bytes =
  SHA-256, deletion of a correcting import restoring the earlier fill, legacy ids, screenshots type check, settings
  validation, deletion only with DELETE, routes through `DeskService.clientMessage`.
- Tests fail with the change reverted: the new file run against `main`'s sources (a worktree of c2279fa) fails at
  import (the new functions do not exist there). Two defects were found by these tests during the work and fixed: a
  blank price cell read as 0, and a header search that could not choose a header needing hand mapping.
- Existing journal tests (`desk-correctness`, `desk-bars`, `desk-pattern-report`, `desk-replay-rewind`): pass unchanged.
- Full `npm test`: 679 tests, 667 pass, 12 fail — exactly the known guarded-environment failures (S02 ×2, S03 ×2, H08 ×2,
  M06, M07 ×2, A05 ×3). (A baseline run on `main` showed 3 more launcher/port failures only because Claude's smoke-check
  desk was occupying a port at the time; with it stopped they pass.)
- Browser smoke check (headless Chromium against a desk started in the container on port 8741 with the simulator; not
  Kevin's desk, not acceptance): opened the journal, imported a NinjaTrader sample through the preview (one bad price
  row reported as a problem on line 5), FIFO/average switch showed day drawdown 802.10 / 602.10 and day nets as in
  example A, tags saved and shown; no page errors.

## Limits

- Preset column names are Claude's choice from the platforms' standard exports; no real export file from any platform
  was available here. The first real file per platform must be checked in the preview (mapping can be fixed there).
- Rithmic order-history rows are per order (average price); partial fills inside an order are not visible there.
- Without platform ids, a changed row cannot be told from a new fill (added, not corrected).
- thinkorswim's Account Trade History has no commissions; futures options from it need the instrument table.
- Unrealized uses the live last trade only for an open Rithmic/Schwab market of the same symbol, else an entered mark.
- Day of an instrument without a known exchange = this computer's calendar date.
- Screenshots and the original file travel over the desk's local websocket (16 MB frame limit): files over 8 MB are not
  archived (their rows still are).
- Browser/desk acceptance on Kevin's desk not done (Claude's wave-1 desk check).

## Desk checklist (≤ 10, on Kevin's desk)

1. Open Trade journal; import a real R|Trader Pro order-history CSV with the Rithmic preset: columns mapped, zone shown, counts match the file.
2. Import the same file again: 0 added, all duplicates.
3. Put a damaged row in a copy (bad price): it is listed with its line and not imported.
4. Switch FIFO ↔ Average cost on a day with a partial close: realized and day results change, the trade total does not.
5. With a live ES market open and a position open in the journal: unrealized shows "live last trade".
6. Review a trade: add tags, a note and a PNG screenshot; reopen the panel — all kept; the tag filter works.
7. Replay on a trade from 2026-10-12: the recording opens 2 minutes before entry.
8. Enter an EUR rate and import an FDAX fill pair (or use the instrument table): USD total labelled user-entered FX.
9. Export JSON and both CSVs; open the CSV in a spreadsheet.
10. Delete one import (type DELETE): its fills go; then confirm nothing was deleted without DELETE.
