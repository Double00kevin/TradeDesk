# fix/seek-under-load-race — speed-independent "merges go on" check (Wave 1, test system)

Test only. No desk, engine or study change.

## Problem
`tests/desk-seek-under-load.test.mjs`, "an exact reopen while live history back-fills merge in pieces …", asserted `loaded.pieces >= 1`: at least one 40 ms background merge piece must run **inside** the reopen. On a fast machine the reopen takes about 37 ms, less than one piece, so no piece can fall inside it.
- **Desk PC:** fails 3 / 3 on `main`, with the reopen at 38 ms idle and 37 ms under load.
- **GitHub CI:** failed once on PR #84 head `1be4573` and passed on `6a2478b`.

The property the test protects held throughout: the reopen took as long with the merges running as without them.

## Change
- The "during" check now applies only where it can be observed: a reopen of at least 3 pieces (120 ms).
- A new check always applies: the merges make progress right after the reopen, within 2 s. If the reopen had held them up, this fails.
- The timing bound (`loaded.ms < 4 × idle + 600`) and every other assertion are unchanged.

## Checks actually run (desk PC, separate worktree)
- `node --test tests/desk-seek-under-load.test.mjs`: 6 / 6 pass, 3 runs out of 3. Before the change: 5 / 6, failing every time.
- **Mutation:** stopping the merge jobs before the new check makes it fail ("the merges went on after the reopen"). Reverted.

## Limits
On slow runners (reopen ≥ 120 ms) the "during" check still runs as before. On fast machines only the progress-after check applies.
