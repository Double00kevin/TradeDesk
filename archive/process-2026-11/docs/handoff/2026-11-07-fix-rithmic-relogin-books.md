# November 7, 2026 — Rithmic books after a same-process re-login (`fix/rithmic-relogin-books`)

The open defect: [2026-11-06 report](2026-11-06-rithmic-relogin-books-defect.md).

**High-risk class** (provider bridge, recovery). Not merged and not installed: that waits for Kevin's deployment decision.

**Investigated from existing records only.** No reconnect, restart, provider request or login was made, and nothing ran against the live desk. Sources:
- the recorder's hour indexes (book events) for every Rithmic market, October 27 → November 7;
- the 6S and ES recordings around November 6 05:14 UTC;
- the hub logs (`server.*.log`, November 1 → 7);
- the bridge and hub source;
- the vendor's R|API+ 13.7 documentation on the desk PC (`runtime\rithmic-baseline\vendor\13.7.0.0\doc\html`).

## What the records show

Every time Rithmic's market-data connection re-logged in inside a running bridge since October 27, across the 13 Rithmic markets:

| What the bridge did after the re-login | Episodes | Price-book snapshot | Order-book snapshot |
|---|---|---|---|
| Nothing: "relogin", never "resubscribed" (November 1, 5 ×3, 6, 7) | 6 | 0 of 78 | 0 of 78 |
| Re-subscribed 0.00–0.08 s after the re-login | 9 | 117 of 117 | **0 of 117** |
| Re-subscribed 0.13–0.15 s after (November 5 15:34Z, November 7 08:01Z) | 2 | 26 of 26 | 22 of 26 (several up to 3 minutes late) |

**A fresh bridge process got both snapshots every time:** every install and Kevin's Disconnect → Connect, Saturdays included.

**What the SDK does by itself.** Within 0.1 s of each re-login, with the bridge doing nothing, the SDK re-sent the session figures and best bid/offer as snapshots. That matches the vendor's documentation: after a broken connection recovers, the SDK re-sends the login and every subscription on its own. **It sent no price-book snapshot and no order-book snapshot.** Those come only when asked for.

## Cause

### 1. Price books left empty: mechanism found, fixed offline, not yet confirmed live

A market-data outage makes the hub empty every Rithmic book and wait for new snapshots. That part is correct: updates were lost.

Only the bridge asks for those snapshots (`Resubscribe`), and only if its main loop *sees* the connection down on one of its checks (about every 50 ms). The re-login itself (the SDK's LoginComplete alert) only reported "relogin" and asked for nothing.

Six times the loop never saw the connection down, so no snapshot was asked for and the books stayed empty for minutes to hours: from November 5, 23:14 CT to November 6, 13:38 CT (05:14–19:38 UTC; daylight saving time ended November 1, so CT is UTC−6). On November 5 the ES book was probably empty from about 08:30 to 09:34 CT. The loop was running each time: it carried out the trade catch-up one second after the re-login.

**Why it didn't see the outage is not known.** The bridge keeps no log, and both possibilities fit the records:
- the disconnected moment was very short. ES stopped 30 s before the re-login, and the SDK may report the break only when the operating system gives up on the connection, then reconnect to R|Trader Pro on this PC almost at once;
- the loop was waiting inside an SDK call for the whole outage.

No "quiet heartbeat" alert appears in any hub log kept on this PC (November 1 onward).

**The fix does not depend on which.** The re-login itself now sets a flag in the bridge that the loop acts on: one `Resubscribe` per recovery, whether or not a check saw the connection down.

**What to expect after the next re-login, on current evidence:** the new code re-subscribes on the loop's next turn after the re-login, normally within 50 ms (longer only if the loop is waiting inside an SDK call). In that window the price books came back every time (117 of 117), and the order books never did (0 of 117, item 2). So the price books should now recover by themselves, and the order books will most likely still stay "rebuilding" until Disconnect → Connect.

### 2. Order books left "rebuilding" after a same-process re-subscription: not established, not fixed

`Resubscribe` asks for the order-book snapshot (`rebuildDboBook`) the same way a fresh start does. After a re-login inside the same process, it was answered:
- in 0 of 117 cases where it was sent within 0.08 s of the re-login;
- in 22 of 26 where it was sent 0.13–0.15 s after.

No error, no refusal (no `SE` line, no rebuild end with a code) and no log line came back in the other cases. The vendor documentation says nothing about this.

**Possible explanation, unconfirmed:** a request sent while the SDK is still re-sending its own subscriptions is lost. Two episodes cannot establish that, and the bridge records nothing that would.

**So no workaround is built:** no delay, no repeated request. Asking for snapshots again and again is what the vendor's guide warns against. The order book stays honestly marked "rebuilding" (not "ready") until its snapshot and rebuild end arrive. **Disconnect Rithmic → Connect Rithmic** in the Connection dialog still restores it. Whether to try a single, slightly delayed order-book request after a re-login is a decision for Kevin, best made after the new log lines have recorded a few re-logins.

### 3. A history-connection outage emptied the books: a related path, fixed

The hub emptied every Rithmic book on *any* "reconnecting" status, including one for the history connection, which carries no book or live data. The bridge never reported the history connection's recovery, so the source would have stayed "reconnecting". Nothing would have asked for snapshots.

This path does **not** appear in the six episodes: each had a market-data re-login. It produces the same symptom, so it is closed here:
- the hub keeps the books through the bridge's own history outage;
- the bridge reports `connected — history-relogin` when the history connection logs in again (only while market data is up; otherwise the market-data recovery reports).

## What changed

**Bridge (`scripts/rithmic_bridge/Worker.cs`)**
- `MdRecovery`: a market-data re-login sets a flag on the SDK's thread. The main loop runs `Resubscribe` once per recovery: after a re-login, or after a disconnection a check did see. Several re-logins before one check count as one. It does not run while a check sees the connection down. A break right after a check can still catch a `Resubscribe`; that one may fail, and the next re-login asks again.
- "relogin" is written before the flag is set, so "resubscribed" always follows it in the hub and in `server.log`.
- `Resubscribe` itself is unchanged.
- A history re-login reports `S connected history-relogin history`.
- After a stop the desk asked for (Disconnect, desk stop, hub heartbeat lost), the bridge's own logout no longer reports "disconnect", so `server.log` keeps those lines for real outages. A forced logout or any other stop still reports it at once.

**Hub (`server/desk/service.mjs`)**
- `sourceState`: a `reconnecting` status for the history connection, with the bridge process running, no longer empties the books. Once the process is gone, every `reconnecting` still does.
- `sourceState`: `connected — relogin (market-data)` empties the books too and makes them wait for snapshots, without un-subscribing. A market-data re-login proves updates were lost, even if no market-data "reconnecting" came first, for example after a history-only one. Without this, an order book could have stayed "ready" with orders that are gone (independent review, finding 1).
- **Diagnostics, narrowly for this defect:**
  - `server.log` now has one line for each recovery step: `[desk] rithmic reconnecting — disconnect (market-data)`, `connected — relogin (market-data)`, `connected — resubscribed (books-rebuilding)`, `connected — history-relogin (history)`. None of these were logged before.
  - 60 s after a re-subscription (one line for a burst of them) there is one line, for example `[desk] rithmic 60 s after resubscribed: price books ready 13/13; order books ready 0/13 (waiting: CME:ESZ6, …)`. It changes nothing on screen. It is not written once the bridge process has ended or the desk is stopping. A newer market-data outage drops the pending count.

**Not changed:** the hub's market-data reconnect handling, the recorder, the recordings, settings and the UI.

## Checks actually run

All offline.

**Bridge**
- Compiled from the branch sources with the Windows .NET Framework `csc.exe` into the session scratchpad. The SDK assembly was read from the live folder after its SHA-256 check; nothing logged in, and the live bridge build was untouched.
- **`BridgeChecks.exe`: ALL BRIDGE CHECKS PASSED** (39), including 6 new checks. They feed real SDK `AlertInfo` objects into the callbacks:
  - a re-login between two loop checks leads to one `Resubscribe` (the November 6 case);
  - so does an outage a check saw, and two re-logins before a check;
  - nothing is due while the connection is down;
  - a history-only outage asks for none and reports `history-relogin` only while market data is up;
  - the statuses are otherwise unchanged;
  - the bridge's own logout after an operator stop reports no outage; a forced logout's does.

**Hub**
- **`tests/desk-rithmic-relogin-books.test.mjs`: 7/7**, run with a fake bridge process:
  - a newer market-data outage drops a pending 60 s count; a history-only one does not;
  - a market-data re-login after a history-only outage empties the books, so no stale order book is shown "ready";
  - no 60 s line once the bridge process has ended or the desk stop has begun;
  - books emptied at a market-data outage and restored only by the snapshots that follow "resubscribed";
  - an order book without its snapshot stays "rebuilding" in what windows are sent;
  - three recoveries in a row: one 60 s line for the burst, and a late snapshot still completes the book;
  - a history-only outage keeps both books, re-sends nothing and returns to "connected";
  - with the bridge process gone, "reconnecting" still empties the books;
  - the server.log lines.
- **The first 4 tests against `main`'s hub: 3 fail**, as expected: the history outage empties the books, and the log lines are missing.
- **The 10 existing test files that touch source status or the bridge, with the new file:** 87/87 on the first commit, 90/90 on the final head.

**Independent review** (a fresh reviewer, on `a83aed6`): "ready", no blockers.
- Findings 1, 2, 3, 6 and 7 are fixed here: the stale-order-book path, the status order, the wording, the check after a stop, and one line per burst.
- Findings 4 and 5 are recorded under Limits.

**Second independent review** (another fresh reviewer, on `8815622`): "ready", no blocker or should-fix.
- Fixed: the November 5–6 outage start time (23:14 CT on November 5, not "00:14 CT November 6", also corrected in the November 6 report, STATUS and the PR #158 report), "within 0.08 s", the timing wording, "minutes to hours", the logout not reported as an outage, and a newer outage dropping a pending count.

**Third independent review** (another fresh reviewer, on `449239a`): "ready", no blocker or should-fix.
- Fixed: the "disconnect" status is hidden only after a stop the desk asked for, never after a forced logout (finding 1, introduced by the previous fix); the protocol wording; a stale comment.
- Recorded under Limits: the history/market-data thread nit.

**Local gate and the review of the final head:** in the PR.

## What stays unproven until a live re-login

These are offline results, not live acceptance. The confirmation needs a re-login that happens on its own; the desk will not force one. They have happened several times a week, mostly around maintenance and weekends.

- **Smallest confirmation, from `server.log` after the next natural re-login:**
  - `connected — relogin` followed within a second by `connected — resubscribed`;
  - then the 60 s line with **price books ready 13/13**.
- **The same line records the order-book outcome** (13/13 or not), which is the evidence item 2 still needs.
- If the order books are not restored, Disconnect → Connect remains the recovery, and the uncertainty stays recorded. Any change to the order-book request (for example waiting briefly after a re-login) would be a separate decision for Kevin.

## Deployment and rollback plan (for Kevin's decision; nothing done yet)

**What installing needs**
- A guarded installer derived from `runtime\claude-evidence\deploy-main-20261107\install.ps1`. It keeps the recheck right before the stop, the automatic return to the previous commit, and the interruption bounds.
- One change: that installer refuses bridge source changes, and this one changes `Worker.cs`. The derived installer allows the bridge rebuild inside the start, as the October 27 Wave 1 install did. The launcher recompiles the bridge from the changed sources. After the start the installer checks:
  - the built worker DLL is newer than its sources;
  - exactly one bridge process is running;
  - Rithmic is connected;
  - the recorder is on.
- No UI rebuild (no `src/` change).
- **Pins:** Previous = `c52b2d5` (installed); Candidate = the merge commit of this PR on `main`.

**Expected recording interruption:** about 10–13 s.
- Wave 1, with a bridge and UI rebuild: 10.9–13.1 s per instrument.
- November 7, without a bridge rebuild: 8.2–9.3 s.

**Best window:** with CME closed (Sunday before 17:00 CT, or the weekday 16:00–17:00 CT pause), when nothing is in flight. A fresh bridge start also gives every book fresh snapshots.

**Startup failure:** the installer stops cleanly, runs `git reset --keep c52b2d5` and starts again. The old bridge is rebuilt from the restored sources. Then it reports.

**Rollback after a working install:**
- The desk keeps running and recording on the new build meanwhile.
- `git revert -m 1 <merge>` on a branch, local gate, fresh review, then a pinned merge.
- A new installer with Previous = this merge and Candidate = the revert's merge commit (never a pin swap).
- Nothing stored changes in this PR (no recording, settings or layout format), so a rollback loses no data.

## Limits

- **Item 2 is open:** the order-book snapshot after a same-process re-subscription. The cause stays uncertain.
- **The reason the bridge's loop missed the six outages is not known.** The fix works either way.
- **The bridge's main loop itself (`Run`) is checked by reading only.** The offline checks call the recovery flag's logic directly, and the hub tests use a fake bridge for the statuses; `Run` needs a logged-in SDK.
- If the SDK delivers history and market-data alerts on different threads, a history re-login at the instant market data breaks could show the source "connected" briefly until the market-data re-login. The books are not affected (third review, nit).
- Bridge checks and hub tests are offline. Nothing here is live acceptance, and no acceptance count changes (154 of 221).
