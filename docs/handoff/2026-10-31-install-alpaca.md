# Alpaca feed merged and installed on the desk — October 31, 2026 (Saturday), 09:27–09:43 CT (`docs/install-20261031`, docs only)

Docs only: no code, harness, engine or row-state change. This file records the merge of PR #109 and the install of `main` e53cbee on the live desk from its evidence on the desk PC (`runtime\claude-evidence\deploy-main-20261031\`, not in git) and a read-only verification of the running desk afterwards, and brings [STATUS](../../STATUS.md#oct10-resume) and [DECISIONS](../../DECISIONS.md#oct31-alpaca-deployment) up to date with it.

## What happened, in plain words

Kevin answered "Yes, merge and install" to the question of whether the Alpaca stock feed should go onto the desk. Claude merged the change (pinned to the exact version that the fifteenth independent review and the local test gate had both passed), then ran the guarded install on the desk: stop the desk cleanly, move the live copy of the code to the merged version, start it again. The desk was off for 5.5 seconds and answering again 9.6 seconds after the stop was issued. No market data was lost: it was Saturday, the stock feed had nothing to deliver, and the Rithmic feed had already dropped out at 07:58 CT that morning. The restart brought Rithmic back at once.

The new stock feed itself is not running yet: it waits for Kevin's Alpaca keys and his choice of plan, and then one switch: saving keys on the running desk does not start the feed, so afterwards Alpaca goes off and on in the desk's Connection & recording dialog, or the desk is restarted. Until then the desk treats stocks exactly as before.

## Visible outcome

- **Merge:** [PR #109](https://github.com/Double00kevin/TradeDesk/pull/109) merged at 09:27:13 CT pinned to its reviewed head `5398a74f8c3e5232c2382e890e3e72684b4eb9fa` (fifteen independent reviews on the branch, the last on this exact head with no findings; the local gate on this head: 1,638 test cases, failed 9 (known 9, unexpected 0); three Codex threads resolved) → **`main` = `e53cbeecd00e28a8b97365ae0faf9b30e2e1e2c8`**.
- **Installed SHA: `e53cbeecd00e28a8b97365ae0faf9b30e2e1e2c8`** on `main`, 09:42 CT. Beyond the previous install (00db8f2) it carries PR #105 (TraderBot install docs), #106 (JSON responses declare `charset=utf-8`), #107 and #108 (US equities research, docs), #110 (GitHub Actions dropped from the merge gate; the local gate) and #109 (the Alpaca equities feed: `server/desk/alpaca.mjs`, the inferred-side labels in the desk UI, the history merge keeping back-filled trade ids, replay engine v19, the F20.01–F20.05 rows, `TradeDesk.cmd alpaca-keys`).
- **Decision (Kevin, October 31, 09:2x CT): "Yes, merge and install"** — the one wave-level deployment decision the [operating policy](../../AGENTS.md#operating-policy) requires for the high-risk PR #109 (market data, recorder, replay engine), and the timing (a Saturday morning, markets closed).
- **Install, 09:42:12–09:42:24 CT**, by the guarded script `install.ps1` in the evidence folder (sha256 5C0F9E7E…), adapted from the reviewed October 30 installer and reviewed read-only by a fresh reviewer before the run ("ready to execute"; its one should-fix taken):
  - precheck PASS (09:33 and again 09:42): live checkout `main` at 00db8f2, clean; `origin/main` = the pinned candidate; no acceptance or benchmark process, no enabled TradeDesk task, no replay open; dependency stamp current; 11 UI sources changed and nothing that needs a dependency, bridge or credential-helper rebuild; hub 39060 up 25.3 h, recorder 345,296,757 lines / 0 failures; Schwab connected; **Rithmic `reconnecting` (disconnect / history) with the bridge 9700 and R|Trader Pro 38552 both running** — accepted by the adapted precheck only in that form;
  - 09:42:12.8 `TradeDesk.cmd stop` → "TradeDesk stopped cleanly" (recorder closed; bridge exited code 0 after its unsubscribe / logout / shutdown calls returned; sim and schwab stopped; exit 0); no desk process left; hub silent;
  - `git pull --ff-only` 00db8f2 → e53cbee on `main`, clean;
  - 09:42:18.3 detached start (`Win32_Process Create`, launcher pid 31404); the launcher **rebuilt the desk UI** (`dist\desk.html` written 09:42:21.5, asserted newer than every UI source); no dependency, bridge or credential-helper rebuild;
  - 09:42:22.5 hub healthy: hub **46640**, supervisor 22068, bridge 7516 (one each); recorder enabled, 0 failures;
  - 09:42:24.6 **Rithmic connected (login-complete, direct-feed)** — the fresh bridge logged in at once although the old one had been in a reconnect loop (the observability state; the last Rithmic record is at 07:58 CT — the server log has no line for the disconnect itself); Schwab connected; **alpaca `stopped / not-started`** (no keys stored: the expected state);
  - `\TradeDesk\desk-autostart` paused around the stop and restored (Ready / Enabled).
  - **INSTALL RESULT: installed** (exit 0).
- **Recording interruption: none measurable.** Desk-down interval (stop issued → start issued) 5.5 s; stop issued → hub healthy 9.6 s (October 30, without a rebuild: 5.7 s / 8.8 s). No instrument had a record in flight at the stop: the last Rithmic record of every CME future is at **07:58:05 CT** (`12.ndjson.gz`), when the old bridge lost the provider; the Schwab symbols' last records are after-hours quotes (02:38–07:53 CT). The hour-14 UTC segments were created by the new desk at 09:42:23 CT with the history requests, 0.8 s after the hub was healthy. Nothing was lost to the install; the restart ended a Rithmic outage of 1 h 44 min. (`restart-gap.json`, `restart-gap.mjs` in the evidence folder.)
- **Verified from the outside at 09:43 CT** (read-only): HEAD = `origin/main` = e53cbee on `main`, clean (only the untracked `.claude/` worktree folder); `TradeDesk.cmd status` "Running at http://127.0.0.1:8740 (pid 46640) … 0 restart(s)"; observability: Rithmic and Schwab connected, alpaca stopped / not-started, recorder 0 failures, 20 markets, heap 42 MB, 0 stalls; `server.err.log` empty; `launcher.log`: the clean stop, "Building the desk UI...", one supervised start.

## Changes in this PR

- `STATUS.md`: the current section's `main` and live-checkout pointers (e53cbee, installed 09:42 CT on October 31); a "Desk state, October 31" bullet (the merge, the install, the Rithmic outage it ended); the Alpaca and `fix/json-charset` development-log bullets marked merged and installed; "Needs Kevin": the stale October 28 Rithmic item replaced, the Alpaca keys and feed-plan choice and the 220-vs-225 row count added as decisions; this install's own bullet.
- `DECISIONS.md`: the Alpaca deployment decision (Kevin, October 31) at the top of the current section.
- **Not changed:** acceptance counts, PROJECT row states (F20.01–F20.05 stay BUILT, none accepted: the install adds no PASS evidence), the acceptance status, RUNBOOK, CLAUDE.md / AGENTS.md (the 220 count is Kevin's call).

## Checks actually run

- The guarded install's own precheck and postcheck (above) and the read-only verification afterwards.
- `node scripts/ci/local-gate.mjs` from this worktree on this branch's head (docs only; the gate block is posted on the PR). The run on the branch's first head cbd70b1 passed (1,638 cases, failed 9, known 9, unexpected 0). The run on 632aa19 (the review fixes, docs only) failed with one unexpected failure, `tests/desk-options-hub2.test.mjs` "capture schedule: a futures-option board a view used is kept …": 2 capture files instead of 3. Cause: after each fake-clock tick the test waits a fixed 20 ms of real time for the capture file to be written; under the full parallel run the write took longer, so the count was one short. The file passes 3 of 3 runs alone; no desk code is in the diff. One retry on the final head under the operating policy's race rule (recorded here with the cause). Follow-up for the test: wait for the write itself instead of 20 ms.
- No browser or acceptance-harness run; no desk window opened on the new build.

## Limits

- Seen on this build: the desk starting, both existing feeds connecting, the recorder running. Not yet: the Alpaca chip, the inferred-side labels and the F20 rows on screen (need Kevin's keys and plan choice; a live check is then the next Wave 2 item), and the v19 replay engine on an open replay (no replay was open; the v18 day keyframes are rebuilt on demand).
- The Rithmic outage of 07:58–09:42 CT on a Saturday cost no market data (CME closed). Why the old bridge's retry loop never got back in while the fresh one logged in at once is not known; the bridge's reconnect behaviour after a weekend disconnect is worth a look if it repeats.
- The install evidence (`runtime\claude-evidence\deploy-main-20261031\`: `install.ps1`, `state*.json`, `start.log`, `before-*` logs, `restart-gap.*`, `REPORT.md`) is on the desk PC, not in git.

## Desk checklist (Wave 2, one job at a time, on e53cbee)

1. Kevin: `TradeDesk.cmd alpaca-keys` (his keys; Claude never sees them) and the feed plan (`iex` Basic at $0, or `sip` Algo Trader Plus at $99/month — a purchase decision). Saving keys on the running desk does not start the feed (the desk checks for keys at its start): afterwards Alpaca off and on in Connection & recording, or a desk restart. Then the live Alpaca check from the [Alpaca handoff](2026-10-30-alpaca-equities-feed.md) checklist, now on the live desk.
2. The pending Wave 2 items unchanged (looks round 9, endurance on an RTH day with Codex closed, the RTH checks).
