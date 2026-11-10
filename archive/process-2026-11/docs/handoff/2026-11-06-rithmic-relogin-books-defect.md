# November 6, 2026 — Open defect: Rithmic books not restored after a re-login (`docs/rithmic-relogin-books-defect`)

Documentation only. Kevin, November 6: record the observed failures as an open recovery defect, separate from PR #158. The underlying cause is not resolved, and today's successful recovery does not close it. No code, test, reconnect or restart was part of this change.

**November 7, `fix/rithmic-relogin-books` ([handoff](2026-11-07-fix-rithmic-relogin-books.md)); not merged or installed, waiting for Kevin's decision.**
- **Empty price books: mechanism found, fixed offline, not yet confirmed live.** The bridge asked for fresh snapshots only if its loop happened to see the connection down. Six recorded re-logins were missed that way; why is still unknown. A re-login now always leads to the re-subscription.
- **A history-connection outage no longer empties the books.**
- **Still open:** order books that stay "rebuilding" after a same-process re-subscription. The cause is not established. On current evidence they will still need Disconnect → Connect after each re-login, even with the fix.

## What happens

After Rithmic's market-data connection drops and logs back in within the same bridge process, the desk's books are not fully restored. While the desk waits for a fresh snapshot of a book, it drops the book updates; trades and the recording are not affected.

- **Price books empty and order data "rebuilding" on all 13 Rithmic markets: November 5, 23:14 CT to November 6, 13:38 CT.** (Corrected November 7: first written as "00:14 CT"; 05:14 UTC is 23:14 CT, standard time since November 1.)
  - After a data stop of about 33 s, the bridge reported "relogin" but never "resubscribed", so no fresh book snapshots were requested.
  - The desk's own re-subscribe got "already-subscribed" from the bridge.
  - The recorder's hour indexes show one subscription mark at 23:14:05 CT (November 5) and no price snapshot, order-book snapshot or rebuild end afterwards, for ES, NQ and 6S.
  - The same pattern (one mark, no snapshot) appears on November 5 from 08:30:46 CT. The first ES price snapshot after it came at 09:34:24 CT, so the ES book was probably empty for about an hour of regular hours.
- **Price books back, order data still "rebuilding": November 6, 13:38–14:17 CT.**
  - Kevin signed back into R|Trader Pro. The bridge reported "resubscribed", and price snapshots arrived within 0.25 s.
  - No order-book snapshot or rebuild end came in about 7 minutes of watching 6E and 6S, while live order messages kept arriving.
  - The same happened on November 5 after the 09:34 and 09:50 CT re-subscribes: ES and 6S had no order-book snapshot until the 11:05 CT desk restart.

## What recovered it

Kevin's Rithmic-only **Disconnect Rithmic → Connect Rithmic** in the desk's Connection dialog, November 6 at 14:17 CT, with R|Trader Pro left signed in and no settings changed:
- The bridge stopped cleanly (exit code 0) and a new bridge process logged in. The desk itself did not restart.
- For ES, NQ, 6E and 6S, the price snapshot, the order-book snapshot and the rebuild end all arrived within 0.6 s.
- All 13 Rithmic markets showed both books "ready". The trade catch-ups ended normally, and the recorder had 0 failures.

Every fresh bridge start seen on November 5 and 6 delivered both snapshots within about a second.

## Not resolved

- **Why the bridge's main loop missed the outage at 23:14 CT on November 5.** It did not notice the market-data connection being down, so it never re-subscribed. The candidates are:
  - it was blocked in an SDK call for the whole outage;
  - the SDK never reported the market-data connection as broken;
  - only the history connection reported a break.
- **Why a same-process re-subscribe brings the price snapshot but not the order-book snapshot.**
- **What would help diagnose it next time:** the bridge keeps no log, and the hub does not log "reconnecting" or "relogin" statuses.
- **Code to look at:** `scripts/rithmic_bridge/Worker.cs` (`Alert`, the `Run` loop, `Resubscribe`, `Execute "sub"`) and `server/desk/service.mjs` (`sourceState`, `subscribe`).
- **Fixing it** is a bridge / hub change in the high-risk class (provider bridge, recovery). It needs its own branch, gate, independent review and Kevin's deployment decision.

**What to do when it happens:** if a Rithmic book stays empty, or the order data stays "rebuilding" for minutes, use Disconnect Rithmic → Connect Rithmic in the Connection dialog.

## Evidence

On the desk PC, not in git: `runtime\claude-evidence\rithmic-books-and-history-20261106.md`. Beside it:
- the four desk snapshots `rithmic-books-20261106-snapshot-*.json`;
- the scan scripts `seg-scan.mjs`, `gap-scan.mjs`, `recovery-scan.mjs` and `hte-scan.mjs`.

The recorder's hour indexes (`runtime\live-store\<date>\rithmic\<market>\<HH>.idx.json`, field `book`) hold the subscription and snapshot marks.

## Checks

- **Reading only:** desk snapshots, the recorder's hour indexes and segments, `server.log`, and the source.
- **Nothing was run against the desk** beyond those reads.
- **No tests or local gate run**, per Kevin's instruction for this step.
