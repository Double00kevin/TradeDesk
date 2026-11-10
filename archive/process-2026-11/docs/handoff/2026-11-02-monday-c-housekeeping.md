# Monday batch, Phase C — browser-state temp files and the Disconnect button (November 2, 2026)


## Visible outcome

- **Item 4.** The desk folder `runtime/desk` stops collecting `browser-state.json.<uuid>.tmp` files. On the live desk there are 2,859 of them (168 MB: 247 from October 23, 2,476 from October 24, 25 from October 27, 109 from October 28, 2 from October 31). When the new hub starts after the install it deletes them (only that name pattern, only files older than an hour, nothing else in the folder) and logs one line: `[desk] browser state: removed 2859 leftover temporary file(s) older than 60 min from …`. A write that fails from now on removes its own temporary file (or logs that it could not; the start-up sweep removes it once it is an hour old) and is logged (at most one line a minute) instead of failing silently.

## What was found

- **Item 4, the cause.** Every 30 s the main desk window sends its layout keys to the hub (`src/desk/browser-state.ts`), and the hub writes them to `runtime/desk/browser-state.json` through a temporary file and a rename (`server/desk/browser-state.mjs`). The leftover files are complete, valid JSON: the write finished and the **rename** failed. Windows refuses to replace a file another program holds open (a backup copy, a virus scan, a tool reading the file), and two renames racing can fail the same way. On October 24 the failures came at up to 281 an hour from midnight to 10:00 CT and again from 17:00 to 22:00 CT, so most likely nearly every save failed that day (the steady 30 s cadence per window fits a target held open better than a rename race) and the hub's copy of the layout (what a backup would hold) stayed stale; the window swallowed the error, and the hub logged nothing. The hub already wrote `settings.json` the right way (`DeskService.saveSettings`: one write at a time, the temporary file removed on failure); the browser-state writer was a second copy that skipped the cleanup.

## Changes

- `server/desk/browser-state.mjs` — `write()` queues: one write at a time; a save asked for while another is waiting its turn replaces its value (a burst is one file write; the newest layout wins); the chain goes on after a failure. `writeNow()` removes its temporary file on any failure (the folder creation sits inside the same try, so that failure is logged too), retries a rename refused with EPERM / EBUSY / EACCES once after 100 ms (the held-open case), and logs a failure through `noteFailure()` (one line a minute at most, with the count of unlogged ones). `sweep()` deletes only plain files named `browser-state.json.<anything>.tmp` in the desk folder older than `TEMP_SWEEP_AGE_MS` (one hour), returns `{ removed, kept, failed }` (`kept`: younger matching files; a directory of a matching name is left alone and not counted) and logs when it removed or failed any. The constructor takes `{ log }` for tests.
- `server/desk/service.mjs` — the start-up calls `sweep()` right after `browserState.load()`, not awaited (thousands of deletes must not delay the start).

## Checks actually run

- `tests/desk-browser-state-writes.test.mjs` (new, 3 tests, every one in its own temporary directory): a failed rename (the target name taken by a directory) rejects, leaves no `.tmp`, touches nothing else and is logged once with later failures counted; two overlapping saves run one after the other and leave exactly `browser-state.json`, a burst of three saves is one file write with the last keys, a save after a failed one still lands; the sweep removes the three old matching files and keeps the young one, `browser-state.json`, `browser-restore.json`, a pre-restore copy, `settings.json.*.tmp`, `other.tmp`, a `.bak` and a directory with a matching name, logs "removed 3 … (1 younger one(s) kept)", and a second sweep removes nothing and says nothing.
- Neighbouring suites, unchanged and passing: `desk-browser-state`, `desk-backup`, `desk-feed-drop`, `desk-residuals-workspace`, `desk-window-memory`, `desk-oct18-fixes`, `desk-platform-hub` (38 tests).
- `tsc --noEmit` clean.
- Local gate (`node scripts/ci/local-gate.mjs` from this worktree, no other gate running): **PASS on e5dd15c** (the first push: 190 files, 1,654 test cases, failed 9 = known 9, unexpected 0, skipped 1; evidence `runtime\gate\20261102T160120Z-e5dd15c\`), posted on the PR; every later head (12ac2ce, aabd622, 9a6451c, caee12e and the final one) has its own gate summary posted on the PR the same way, each with "known 9, unexpected 0".

## Limits

- The reopen after Keep running (`connectionDialog(ctx, doc, edited)`) is not under test (it needs a DOM); checked by hand that `form().get()` returns exactly the eight keys the initial-values object has, so the edited values fit.
- The Schwab status line reads "stopped — Schwab login needed (Schwab login needed — run TradeDesk.cmd schwab-login)": the cause and Schwab's own detail say the same thing twice. The detail text is in `server/desk/schwab.mjs`, a Phase B file, so it stays as it is in this batch.

- The dialog was not opened in a browser from this branch (no desk is started from a worktree during market hours). The wording and the decisions are what the tests cover; the look is for the post-close install's desk check.
- The sweep runs when the new hub starts, i.e. at the install. This PR deleted nothing on the live desk; the count above was taken read-only.
- The 100 ms rename retry covers a file held open briefly. A file held open for longer still fails the save; it is now logged, and the window saves again 30 s later.
- The stop question is a desk dialog like the settings dialog itself; the form's edits survive Keep running because they are passed back in, not kept by the browser.

## Desk checklist (after the install)

1. `server.log` of the new hub: one `browser state: removed 2859 leftover temporary file(s)` line; `runtime/desk` holds `browser-state.json` and no `.tmp` files.
4. After the close (CME break 16:00–17:00 CT, US after 20:00 ET): the same click asks nothing.
5. Over the following days: no new `.tmp` file in `runtime/desk`, and `browser-state.json` keeps a fresh `savedAt`.
