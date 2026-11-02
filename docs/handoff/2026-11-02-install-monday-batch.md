# November 2, 2026 — the Monday fix batch merged and installed during the session (`docs/install-monday`, docs only)

## Visible outcome

The three Monday phases ([findings](2026-11-02-monday-findings.md)) are merged and on the live desk since **13:14 CT**. Seen working on the live desk or in its log after the install: the instrument dialog says what it means on Alpaca and warns that a selection changes every linked panel (and hides the futures buttons for US stocks); the 15-second chart has the same previous close as the 5-minute chart; the heatmap panel says why Schwab books give no regime; the DOM's previous close on a Schwab stock is dated the previous trading day; the Alpaca bar check explains a differing minute; no CME options board started; the hub's layout copy removed the 2,859 leftover temp files at start and leaks none. Covered by the branches' tests only, not yet seen live: the chart no longer claiming gamma is disabled on an Alpaca stock while the levels draw, a Schwab chart saying why its volume line is empty (item 10), a CME options board logging who started it and stopping when nobody watches, and the Connection dialog's Disconnect button naming what it stops and asking first during market hours (Kevin's desk checklist below).

## What was merged

| PR | Phase | Merge | Pinned head | Gate | Reviews |
|---|---|---|---|---|---|
| [#128](https://github.com/Double00kevin/TradeDesk/pull/128) | C — temp-file leak, Disconnect button | 839da30 | e03e74e | PASS on e03e74e | fresh reviews of 9a6451c, caee12e, e03e74e; two Codex threads answered, resolved by the parent |
| [#129](https://github.com/Double00kevin/TradeDesk/pull/129) | A — what the screen says (items 1, 2, 5, 8, 9, 10, 12, 15) | eae8c80 | fa9864c | PASS on fa9864c | eight fresh reviews; two Codex threads (corporate adjustments on the reference history; the range-only regime readout) fixed with tests, answered, resolved |
| [#130](https://github.com/Double00kevin/TradeDesk/pull/130) | B — previous close on stocks, opening-minute bar check, CME option boards | 6fb1eff | 40d9c16 | PASS on 40d9c16 (1,672 cases) | four fresh reviews; one Codex thread answered and resolved |

Main was merged into A and B after C landed (STATUS bullets kept both); the combined main 6fb1eff passed the gate once more from the install worktree before the install: 1,684 cases, known 9, unexpected 0 (`runtime\gate\20261102T182234Z-6fb1eff` in `.claude\worktrees\install-weekend-anchor`).

## The install

Kevin's decision: "install after the close" (10:5x CT), then, told the cost (about ten seconds down, a ten-second hole in the recorded book, trades back-filled), "absolutely, Im not using it right now so knock it all out" (13:12 CT). Script `runtime\claude-evidence\deploy-main-20261102\install.ps1`, the October 31 evening script with the candidate, previous and evidence paths changed (diff checked); precheck pass at 12:22 and 13:13 CT (UI rebuild expected for 11 files; no helper or bridge rebuild).

| Step | Time (CT) |
|---|---|
| Stop issued → "stopped cleanly" | 13:13:58 |
| Fast-forward 54a8761 → 6fb1eff | between the stop and the start (13:13:58–13:14:04) |
| Detached start issued | 13:14:04 |
| Hub healthy (pid 34100; Rithmic, Schwab, Alpaca connected; recorder 0 failures) | 13:14:07.7 |
| Stop → healthy | **9.5 s** (desk down 5.9 s) |

Recording interruption measured from the live store (`restart-gap.json`, 22 instruments): ES / NQ / RTY / MES / MNQ 9.7 s; Alpaca SPCX 10.6 s, SPY 9.1 s; Schwab SPCX / SPY / QQQ / META 9.8 s; min 9.1 s, max 16.9 s (NCPL, a quiet stock: its last print before the stop was 6.4 s earlier). Trades on Alpaca and Schwab are back-filled after a reconnect; the book is not.

## Checks actually run after the install (13:14–13:18 CT)

- Hub log: "browser state: removed 2859 leftover temporary file(s) older than 60 min"; 0 left in `runtime\desk`.
- Hub log: "alpaca bar check SPCX 19:14Z: … the desk subscribed to the stream inside this minute, so 3 prints / 1125 shares before that were not streamed"; same for SPY. No CME options board line.
- `/api/desk/snapshot?market=schwab|US:SPY`: `settle` 755.72 dated 2026-10-30 (was 769.36 dated 2026-10-29 in the morning).
- `/api/desk/observability`: hub 34100, three sources connected, recorder 0 failures, 22 markets.
- Built-in browser pane (its own layout, nothing of Kevin's touched): the Select instrument dialog's link sentence, the hidden futures chips for US stocks, the Alpaca name-search sentence; an SPCX chart on Alpaca lists only "footprint: limited (inferred side)" among its feature states; SPY on Schwab: the 5-minute and 15-second charts both read "vs prev close 757.12 (10-30)"; the heatmap panel reads "TD Regime: not available on Schwab books — …".

## Limits

- Not seen on the live desk: the chart's gamma line with gamma confirmed on (the pane's chart did not register as a gamma watcher in the snapshot; the unit test in `tests/desk-monday-a-wording.test.mjs` is the evidence), the Disconnect confirmation (not clicked on the live desk), a CME options board start/stop (none ran).
- Residuals recorded in the findings file as items 16–18: two previous-close values on a Schwab stock (DOM 755.72 vs charts 757.12, both dated Friday); the DOM on the Alpaca source has no previous close; the snapshot's gex section is empty until a window watches the market.

## Desk checklist (Kevin, when he is back at the screen)

1. SPCX chart on Alpaca: no yellow "Disabled — Gamma / options …" line while the levels are drawn.
2. Select instrument on the Alpaca source: the sentence under the SPCX row says name search is unavailable and the row can be selected.
3. SPY · DOM on Schwab: the header says "prior settlement 2026-10-30".
4. Options → Connection & recording: the Disconnect button names what it stops; Schwab and Alpaca have status lines.
5. SPY chart on the Schwab source: a line under the toolbar says volume and footprint need individual trades, which Schwab level 1 does not carry (prints come from the Alpaca source).
