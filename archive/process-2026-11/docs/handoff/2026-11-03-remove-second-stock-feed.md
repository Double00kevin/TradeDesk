# November 3, 2026 — the second stock feed removed (`chore/remove-second-stock-feed`)

Kevin's decision: "simplify everything", Rithmic and Schwab only ([decision](../../DECISIONS.md#nov3-rithmic-and-schwab-only)).

## What you see

- One fewer chip in the top bar, and no toggle or feed choice for that source in Connection & recording.
- Stock charts, the DOM and the books run on Schwab, as the Schwab option already did.
- On a stock there is now no trade-by-trade tape, so anything fed only by individual stock prints has nothing to draw from. A Schwab chart states why (the capability row: level 1 carries no individual trades).
- Futures on Rithmic: no behaviour change.

## What changed

- **Removed:** the source itself, its key-saving command, its tests and fixture, its reference document, its entry in the credential helper's allow list, and its settings.
- **Removed from the hub:** the code only that source used: the failed-history refill, the short-minute repair and its `TS` line, the inferred side basis and its wording.
- **Kept:** the general adapter contract and the general trade-id handling in the market engine, which are not specific to that source. A source with trades and no depth is still tested, through a declared table in `tests/desk-monday-a-wording.test.mjs`.
- **Replay engine version 20:** source comments in `server/desk/market.mjs` changed, so the fingerprint changed. Replay results are the same; saved keyframes rebuild on first use.
- **Rows:** F20.01–F20.05 and F20.07 are out of the Complete count: 221 rows, 154 accepted, 67 open. F20.06 (the Schwab book merge) stays.
- **Documents:** the reports about that source are deleted; other documents lose the lines that named it. The originals are in git history, which is not rewritten.

## Checks

The local gate and the review are reported on the PR.

## Limits

- Saved desk state is not in git. `runtime\desk\settings.json` still names the removed source; it is cleaned at install, and the watched SPY and SPCX on that source are already watched on Schwab.
- Recorded data for that source (three days under `runtime\live-store`, plus derived files) goes to the Recycle Bin at install, for Kevin to empty.
- The saved keys in Windows Credential Manager and the provider account are Kevin's to remove.

## Desk checklist

1. The desk starts; Rithmic and Schwab connect; the recorder shows 0 failures.
2. An ES or NQ chart and DOM update live.
3. A SPY chart and DOM update live on Schwab.
4. Connection & recording shows only Rithmic and Schwab.
