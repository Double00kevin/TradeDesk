# November 2, 2026 — the Monday fix batch merged and installed during the session (`docs/install-monday`, docs only)

## Visible outcome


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
| Stop → healthy | **9.5 s** (desk down 5.9 s) |


## Checks actually run after the install (13:14–13:18 CT)

- Hub log: "browser state: removed 2859 leftover temporary file(s) older than 60 min"; 0 left in `runtime\desk`.
- `/api/desk/snapshot?market=schwab|US:SPY`: `settle` 755.72 dated 2026-10-30 (was 769.36 dated 2026-10-29 in the morning).
- `/api/desk/observability`: hub 34100, three sources connected, recorder 0 failures, 22 markets.

## Limits

- Not seen on the live desk: the chart's gamma line with gamma confirmed on (the pane's chart did not register as a gamma watcher in the snapshot; the unit test in `tests/desk-monday-a-wording.test.mjs` is the evidence), the Disconnect confirmation (not clicked on the live desk), a CME options board start/stop (none ran).

## Desk checklist (Kevin, when he is back at the screen)

3. SPY · DOM on Schwab: the header says "prior settlement 2026-10-30".
