# Two new project rows: the Schwab book merge (F20.06) and the two-line stock market (F20.07) — October 31, 2026 (`docs/two-line-chart-row`, docs and bookkeeping only)

Kevin's instruction of October 31, after the [Schwab book research](2026-10-31-schwab-book-research.md): "record the two line chart as a project item", and "keep a note on the options_book thing … dont forget". No desk code changes; the book merge itself is being built in its own session and gets its own handoff.

## What was recorded

- **F20.06 — Schwab Level 2 books combined.** The NYSE and Nasdaq books summed per price for every watched stock, the market-maker list per level kept and recorded, the DOM showing the combined size and the per-firm breakdown, labelled honestly ("Schwab books, NYSE + Nasdaq, one snapshot a second, up to 15 levels per exchange"). State MISSING (in build); Kevin's deployment decision before install. Authorization: Kevin, October 31, after the research — "I was going to ask if we could combine those two from both nyse and nasdaq together, for a more full book, thats the obvious fix for sure", then "we need to be able to record and display all that we can … 100% fully utilize this schwab api stuff", and his choice to start the build in its own session.
- **F20.07 — Two-line stock market.** One market that takes trades, quotes and bars from Alpaca and book images from Schwab, so the absorption signal turns on for stocks with both provenances shown. State MISSING, not scheduled; needs an acceptance contract first (the two lines' clocks, the capability text, replay, one line dropping).
- **OPTIONS_BOOK note** under the F20 section of PROJECT: Schwab's options Level 2 book, same shape as the stock books, unused; a candidate input for the options and gamma work once a live sample is measured. Not a row.

## Bookkeeping changed with the rows

- `scripts/acceptance/matrix.mjs`: two matrix rows (data source S for F20.06; A and S for F20.07; manual steps under 140 characters as the harness test requires). `docs/ACCEPTANCE.md` regenerated: 227 rows.
- Counts: 225 → **227 rows / 95 features** in `STATUS.md` (the goal line, "154 of 227", "Features 49/95", the open 220-vs-225 item now reads 227), `PROJECT.md` ("all 227 rows"), the F20 pointer (F20.01–F20.07), and the two count tests (`tests/acceptance-status-script.test.mjs` 227 and [95, 28, 16, 88]; `tests/acceptance-harness.test.mjs` 139 PROJECT rows, 95 F). CLAUDE.md and AGENTS.md still say 220 — Kevin's open call (accept 227, or keep 220 by moving the F20 rows outside the Complete count).
- Accepted counts unchanged (154); no row state changed.

## Checks actually run

- `node scripts/acceptance/matrix.mjs --write` (227 rows written).
- `node --test tests/acceptance-status-script.test.mjs tests/acceptance-harness.test.mjs`: 22/22 (after two corrections: the F20.06 manual step was 169 characters, over the 140 limit; the expected kind counts had to read 95 features).
- `node scripts/ci/local-gate.mjs` on the branch head (posted on the PR).

## Limits

Rows only: nothing is built or accepted by this change. The F20.06 state is updated at the merge of the build PR, by the session that merges it.
