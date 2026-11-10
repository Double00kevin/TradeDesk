<a id="oct10-launch-stop"></a>
## Start, stop and live check — November 7, 2026

**Freeze in effect (Kevin, November 7):** keep TradeDesk stopped and project startup/jobs disabled until Kevin explicitly resumes. Done and verified on November 7:
- `\TradeDesk\desk-autostart` disabled at 20:08 CT;
- desk stopped cleanly at 20:09 CT;
- no TradeDesk process or 8740 listener left.

Results, evidence and how to restore the task are in the [freeze handoff](docs/handoff/2026-11-07-project-freeze.md). The normal start instructions below are for a later authorized resume, not an instruction to start now.

Windows PowerShell 5.1 or a double-click; no administrator rights.

| Action | Command (from `C:\Users\doubl\Projects\TradeDesk`) |
|---|---|
| Start / reopen the window | `TradeDesk.cmd` |
| Automatic start | Windows task `\TradeDesk\desk-autostart`, **disabled since the November 7 freeze; re-enable only on Kevin's resume** ([freeze handoff](docs/handoff/2026-11-07-project-freeze.md)). When enabled: 30 s after Kevin signs in to Windows, as his normal user; leaves a running desk alone; declines every provider login prompt; nothing before sign-in. It does not start R\|Trader Pro: after a restart R\|Trader Pro must be running and logged in (Allow Plug-ins; Kevin's step) and Schwab renewed if asked, and a source that is not connected does not record. Outcome and logs: `runtime\desk\autostart\`. The desk's cold start worked after the restart of November 1, 20:40 CT (`last-run.json`: started, hub 3640). Off switch: `Disable-ScheduledTask -TaskPath '\TradeDesk\' -TaskName 'desk-autostart'`. [Record](docs/handoff/2026-10-29-desk-autostart.md). |
| Stop | `TradeDesk.cmd stop`. Verify its outcome against `runtime\desk\shutdown-result.json`, matched to this stop's request id and desk pid: stopped cleanly, stopped WITH ERRORS (each listed), or outcome unknown. Only a clean stop with the bridge's own logout report supports the flushed-recording / bridge-logout claim. Do not infer success merely from absent processes; preserve any error or unknown outcome. Exit code 2 for errors or unknown. Run it from the repository folder (`cd /d` there first), or `cmd` cannot find `TradeDesk.cmd`. |
| Is it running? | `TradeDesk.cmd status` — also lists automatic restarts (time, exit code, last heap/RSS, crash report) and says plainly when restarts stopped. |
| Save / replace the R\|Trader Pro login | `TradeDesk.cmd login` |
| Remove the saved login | `TradeDesk.cmd forget-login` |
| Log in to Schwab (stocks/ETFs, options gamma; Schwab asks every 7 days) | `TradeDesk.cmd schwab-login` |
| Desktop shortcut | `TradeDesk.cmd shortcut` |
| Force rebuild (packages, UI, bridge + bridge checks) | `TradeDesk.cmd rebuild` |
| Back up desk state (no default folder; the folder must exist) | `TradeDesk.cmd backup D:\TradeDesk-backups` (add `with-recordings` for recordings and chain captures) — writes a new `TradeDesk-backup-<UTC time>` subfolder and prints "verified … n of n hashes equal" ([DEFINITIONS P1](docs/DEFINITIONS.md#desk-backup)) |
| Check a backup | `TradeDesk.cmd backup-verify D:\TradeDesk-backups\TradeDesk-backup-…` |
| Restore desk state (stop the desk first) | `TradeDesk.cmd restore D:\TradeDesk-backups\TradeDesk-backup-…` (add `exact` to drop files not in the backup); what it replaces is kept in `runtime\backups\pre-restore-<UTC time>`; the desk window takes the restored layout on its next connection |
| Recording provenance | `TradeDesk.cmd provenance` (all days), `provenance 2026-10-22`, `provenance view`; also Replay panel → Provenance ([DEFINITIONS P2](docs/DEFINITIONS.md#recording-provenance)) |
| Expected-move calibration | `TradeDesk.cmd em-calibration`; also gamma panel → Calibration… ([DEFINITIONS P3](docs/DEFINITIONS.md#em-calibration)) |

**Checkpoint target (verified October 12):** use http://127.0.0.1:8740 for the current desk. The older shared-workspace host remains on 8741 (PID 38068) and reads the same rebuilt dist pages; it is not the checkpoint desk. No agent stopped it. Keep its post-rebuild compatibility unverified and include it as background load in workload reporting.

What start does: finds Node.js ≥ 22.13 (Program Files, PATH, or downloads a SHA-256-verified portable copy into `runtime\node`), runs `npm ci` when `package-lock.json` changed, rebuilds the UI and the bridge when their sources are newer, asks once to save the R|Trader Pro login (Windows Credential Manager, target `TradeDesk/Rithmic`), offers the Schwab login when it is missing or within a day of Schwab's 7-day limit, warns if R|Trader Pro is not running, starts `scripts\desk\supervisor.mjs` hidden, which starts `server\hub.mjs` on http://127.0.0.1:8740 (`TRADEDESK_PORT` overrides), and opens a Chrome/Edge app window.

**Supervision (batch fix/launcher-supervision, October 22).** The supervisor restarts the hub after any exit that was not a requested stop (crash, Task Manager, out of memory): after 5 s, 15 s, then 60 s; after more than 5 unexpected exits within an hour it stops restarting and says so in `launcher.log` and `TradeDesk.cmd status`. Each start reconnects the R\|Trader Pro plug-in as a normal start does. `TradeDesk.cmd stop` (also during a restart wait) and a signal are requested stops and are never restarted. The restarted desk shows one line in Diagnostics → Server → Restart: "restarted after an unexpected exit at HH:MM (report: …)". The hub runs with `--max-old-space-size=2560` (`TRADEDESK_HUB_HEAP_MB` overrides; the hub logs its V8 heap limit and the PC's memory at start), Node diagnostic reports on fatal errors and uncaught exceptions into `runtime\desk\crash\`, warns in `server.log` above 1.6 GB post-GC heap and refuses new replays above 1.9 GB; a replay paused with no window viewing it for 10 minutes is released from memory (Reopen restores it from its checkpoint).

Logs (`runtime\desk\`): `launcher.log` (launcher and supervisor; unexpected exits with exit code/signal, last heap/RSS and report), `server.log`, `server.err.log` (current hub), `supervisor.err.log`. Before every hub start the previous `server.log` / `server.err.log` / `supervisor.err.log` are renamed to `<name>.<yyyyMMdd-HHmmss>.log` — never overwritten; rotated logs and crash reports are kept while among the 20 newest and at most 14 days old. State: `supervisor.json`; `server.pid` is the hub. Crash test for the desk checklist: `set TRADEDESK_CRASH_TEST=uncaught` (or `oom`, with `set TRADEDESK_HUB_HEAP_MB=256`) before `TradeDesk.cmd` — the first hub crashes about 1 s after start, writes a report, and the restarted hub runs normally.

**Rithmic reads "login timed out" again and again (November 4, 2026):** look at R|Trader Pro first. If it has lost its own connection the desk cannot recover, and Kevin signs it back in. Seen once, on November 4, in the evening break: the desk connected on its next try, within about a minute and a half, with no restart. Trades came back from the session open, at most one contract short on the 11 of 13 markets checked; the order book for the gap did not. A drop in the middle of a session has not been seen in the logs since October 31. ([Report](docs/handoff/2026-11-04-schwab-evening-checks.md).)

**Live check at the next market open (Kevin; paused during the November 7 freeze until he resumes):** 1) R|Trader Pro logged in with Allow Plug-ins. 2) `TradeDesk.cmd` — the Rithmic chip turns green and the first chart shows the live front-month ES. 3) In Time & Sales, prints show BUY/SELL (exchange aggressor); in the footprint the bid × ask cells fill on both sides. 4) DOM shows `book ready + MBO`. 5) Add another product (New → any chart → symbol) to confirm any instrument; add QQQ with source "Stocks / ETFs (Schwab)" and turn on GAMMA on the NQ chart (levels projected from QQQ). 6) `TradeDesk.cmd stop`; R|Trader Pro stays connected. Report anything that differs.

<a id="oct10-public-config"></a>
### Configuration and locations

| Item | Value |
|---|---|
| Server | `server/hub.mjs` on 127.0.0.1:8740; `/` = desk, `/ws` = desk WebSocket (same-origin only), `POST /api/desk/shutdown` with the token in `runtime\desk\control.token`. |
| Desk settings | `runtime\desk\settings.json` (instruments, auto-connect, recorder retention/cap, Schwab on/off), alerts `alerts.json` / `alerts-log.ndjson`, journal `journal.json`, named workspaces `workspaces\`. |
| Recordings | Current production: `runtime\live-store\<day>\<source>\<instrument>\HH.ndjson.gz`. Pending segment format (staged, FIX9): `HH.ndjson.gz`, then `HH.p001.ndjson.gz`, `HH.p002…`, each with its matching `.idx.json`; preserve and fingerprint all segments/sidecars after a Kevin-operated stop. Existing/damaged files remain unchanged. 30 days, 50 GB cap. |
| Bridge | `runtime\rithmic-live\bin` (built by `scripts\rithmic_bridge\build.ps1`), connection settings `runtime\rithmic-live\connection.config` (public values only). R\|Trader Pro plug-in ports MD 127.0.0.1:3010, IH 127.0.0.1:3012. |
| Login | Windows Credential Manager, generic credential `TradeDesk/Rithmic`, read only by the bridge. |
| Schwab login | Windows Credential Manager `com.tradedesk.local.schwab/oauth_token`, via `runtime\desk\bin\TradeDesk.CredStore.exe` (built by the launcher). `TradeDesk.cmd schwab-login` every 7 days (Schwab's rule); the desk renews the 30-minute access token itself. |
| Test switches | `TRADEDESK_DESK=0` (no desk), `TRADEDESK_DESK_AUTOCONNECT=0` (never connect sources), `TRADEDESK_DESK_RUNTIME` (isolated runtime), `TRADEDESK_DAY_KEYFRAMES=0` (no day-keyframe job). |
| Day keyframes | Built by the desk itself after each UTC day's recording is complete (about 15 min after 19:00 CT), for the newest 3 recorded days: `runtime\live-store-derived\<day>\<source>\<KEY>\keyframes\<context>\` (`day.json` + `.kf`/`.kfh`), ~1.2 GB for a full 12-instrument day; a 12-instrument day takes ~10–15 min of one background worker. Progress: the desk status `dayKeyframes` (state, current instrument, done); `server.log` "day keyframes <day> <source> <KEY>: …" per instrument. Off: `"dayKeyframes": false` in `settings.json`. Rules: [DEFINITIONS](docs/DEFINITIONS.md#day-keyframes). |

<a id="oct10-recovery"></a>
### Recovery

Bridge fails to build: `TradeDesk.cmd rebuild` and read the compiler output; the SDK must be `runtime\rithmic-plugin-probe\sdk\rapiplus.dll` (SHA-256 CE3E9A45…D770). Rithmic chip red with `credentials-missing`: `TradeDesk.cmd login`. `login-rejected`: the saved login differs from R|Trader Pro's — save it again. Rithmic chip "reconnecting — hub heartbeat lost — restarting": the hub's event loop was blocked for 20 s or more; the desk restarts the bridge by itself (5, 10, 30, 60 s back-off) — look in `runtime\desk\server.log` for the `event loop stalled` line just before it (what was running) and report it. "stopped — operator stop" is a stop from the desk (Disconnect Rithmic, the Schwab toggle switched off in Connection & recording, or a desk stop; the chips’ hovers and the dialog name the one that applies to that source); any other stopped/error cause is named on the chip and in `server.log` with the exit code ([supervision rules](docs/LIVE_PROTOCOL.md#bridge-supervision)). Desk went away by itself: `TradeDesk.cmd status` and `launcher.log` (the `EXITED UNEXPECTEDLY` line names the exit code, last heap/RSS and the crash report in `runtime\desk\crash\`); the server logs of that run are the newest `server.<stamp>.log` / `server.err.<stamp>.log`. Server will not start: `runtime\desk\server.err.log`; port busy → `TradeDesk.cmd stop` or set `TRADEDESK_PORT`. The pre-desk bridge binaries are kept in `runtime\rithmic-live\bin.before-desk`; archives listed in the historical sections below are untouched.

<a id="final-acceptance"></a>
### Final acceptance (wave 5 harness, October 22, 2026)

Matrix and pass criteria: [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md); budgets: [DEFINITIONS](docs/DEFINITIONS.md#budgets); what each script does: [handoff](docs/handoff/2026-10-22-acceptance-harness.md). The scripts drive the **running** desk (http://127.0.0.1:8740) in their own fresh Chrome or Edge profile (`--channel msedge` for Edge) — never Kevin's profile, layout or browser storage — through a read-only hook that exists only with `?acceptance=1`. They open their own replays and panels, and at the end close those replays and remove any instrument they added to the watch list (each report's "Restore" section lists what was done). No order, login or provider action. Reports and screenshots: `runtime\acceptance\<date>\<script>-<time>\` (`report.md`, `report.json`, `screens\`). From `C:\Users\doubl\Projects\TradeDesk` in PowerShell, with the desk started by `TradeDesk.cmd` (its start runs `npm ci` once for the new dev dependency `playwright-core`; it downloads no browser):

```powershell
# 0. Readiness before any browser or live run: GO / HOLD with reasons, both commits (exit 1 = hold, 2 = facts not gathered); --needs browser,rithmic for a live run
node scripts\acceptance\readiness.mjs --needs browser --desk . --write
# 1. Correctness on the 2026-10-12 recording (replay at 11:58:00 CT; any time: --at "2026-10-12 10:30:00")
node scripts\acceptance\run.mjs --channel chrome
# 2. Live budgets on the 12 watched instruments, 6 charts, 3 child windows (during RTH; leave the windows uncovered)
node scripts\acceptance\budgets.mjs --phase live --channel chrome --minutes 15
# 3. Seek budgets on the recording, then the two reopen budgets across one desk restart
node scripts\acceptance\budgets.mjs --phase seeks --channel chrome
.\TradeDesk.cmd stop
node scripts\acceptance\budgets.mjs --phase set-aside
.\TradeDesk.cmd
node scripts\acceptance\budgets.mjs --phase reopen --channel chrome
# 4. Endurance: sampling must start before 08:30 CT on a weekday; the default run continues through 15:00 CT
node scripts\acceptance\endurance.mjs --channel chrome --hours 6.5
node scripts\acceptance\endurance.mjs summary runtime\acceptance\<date>\endurance-<time>\endurance.ndjson
```

Looks (the manual steps that are a look): `node scripts\acceptance\run.mjs --channel chrome --suite looks` (on the 2026-10-12 replay at 11:58 CT; `--day 2026-10-23` for the looks that need an earlier session or the 30-min pace baseline; `--looks E04,F09.06` for some) saves one screenshot per look in `screens\looks-*.png` and `looks.md` beside the report (rows, what to look for, the harness's own numbers); every look is reported LOOK, never PASS — the PM decides. The TD Reload / TD Wall looks may seek the replay to where a band / wall exists (whole-day scans, a few minutes on a full MBO day; back to the target afterwards; `--looks-scan target` skips that).

`run.mjs` re-runs itself with a 12 GB heap (`--max-old-space-size=12288`, at most 60 % of the PC's memory; `TRADEDESK_HARNESS_HEAP_MB` overrides) when it was started without a heap limit: a full market-by-order day's expected tapes need several GB (2026-10-23 ran Node's default heap out). `set-aside` runs only while the desk is stopped and moves just the checkpoint and keyframes the seeks phase made for its own cold-reopen replay into that run's folder. Cold seeks of a recorded day start from its precomputed day keyframes once the desk has built them (after the day's close; [DEFINITIONS](docs/DEFINITIONS.md#day-keyframes)); a run right after a desk install sees them only for days the job has finished (`dayKeyframes.done` in status). Headless bench on a copy of a day: `node --max-old-space-size=2560 --expose-gc scripts\bench\full-day-seek.mjs <copy runtime> --day 2026-10-23 --schwab-hours --day-keyframes --json out.json`. Hub metrics for any run: `Invoke-RestMethod http://127.0.0.1:8740/api/desk/metrics` (read-only). Desk snapshot for a local client (TraderBot; read-only, loopback, [contract](docs/SNAPSHOT_API.md)): `Invoke-RestMethod http://127.0.0.1:8740/api/desk/snapshot` (discovery) and `?market=<id from discovery>` for one market. A report labelled `container` is a harness check, never acceptance.

Procedures below this point are historical.

<a id="rithmic-shared-host-restored"></a>
## Current Rithmic operation — restored shared-host path; user-operated simultaneous test pending — October 9, 2026

**STATUS: PARTIAL.** [Restoration and actual offline checks](STATUS.md#rithmic-shared-host-restored) supersede the earlier proposal below. Direct Phidias R|Protocol is a paused alternative, not this route; do not run its -Connect command. Test conformance and SampleOrder remain inactive. Conformance approval is pending. **The user says Quantower is not installed. Do not claim simultaneous acceptance or invent a Quantower launch command.** Installation/path verification is a separate prerequisite; nothing was installed or purchased here.

Five verified shared-bridge files are restored to runtime/rithmic-live/bin. The manual Python start branch is enabled; old .NET build/conformance/probes remain retired. No SDK/source rebuild, dependency change or direct data fallback. Normal offline mode remains the default. --shared-host selects existing recorder integration without logging in or launching a recorder; --port=PORT selects a loopback listener. Existing offline8740 can remain running alongside shared8741. The shared URL uses a separate browser origin/storage from8740; it does not copy or overwrite that origin's saved desk.

**Commands: ordinary Windows PowerShell5.1, no administrator, registry or execution-policy change.** Run during an active session for the exact contracts; quiet/closed-market data delivery is inconclusive. If R|Trader Pro is already running and connected with plugins, leave it running. Only launch this verified installed executable when needed:

```powershell
Start-Process -FilePath 'C:/Program Files (x86)/Rithmic/Rithmic Trader Pro/Rithmic Trader Pro.exe'
```

Use its native local login dialog and the existing Phidias market-data System/gateway. Historical working host evidence was Rithmic Paper Trading / Chicago Area; confirm the current host selection yourself. Enable Allow Plugins in its login configuration and wait for the host's market-data connection. Do not switch it to Test because the bridge retains Test/Orangeburg constructor administrative parameters: plugin MD/IH data comes from the host. Do not restart/evict another platform to force a test or change protections. This read-only listener check should show both local3010 and3012; their presence alone is not login/data evidence:

```powershell
Get-NetTCPConnection -State Listen | Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -in @(3010,3012) } | Select-Object LocalAddress,LocalPort,OwningProcess
```

After Quantower is installed and its actual launch path is verified, open it locally. In its Rithmic connection settings select **Use RTrader**, the same market-data credentials/server as the host, and connect only after R|Trader Pro. Use native private credential fields, never command arguments or pasted credentials. [Current official plugin instructions](https://help.quantower.com/quantower/connections/connection-to-rithmic). Select the exact CME NQZ6 and/or ESZ6 contract in both clients, not an automatically rolled/continuous alias; verify availability in the host. The preserved TradeDesk worker subscribes both contracts; it has no account selection, TradingSystem/PnL point or order API call. Quantower being order-capable does not authorize any order.

In one foreground PowerShell terminal, start TradeDesk's existing built workspace in shared mode:

```powershell
& 'C:/Users/doubl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe' 'C:/Users/doubl/Projects/TradeDesk/scripts/start-workspace.mjs' --serve-built --shared-host --port=8741
```

Expected: `TradeDesk SHARED-HOST workspace READY: http://127.0.0.1:8741/workspace.html`, with recorder-start-separately/hub-no-provider-login disclosure. Open [the shared workspace](http://127.0.0.1:8741/workspace.html). Existing saved/offline work stays intact. If8741 is occupied, the launcher refuses; do not replace its listener. At this stage the old stopped recording can reopen; this is not fresh data.

In a second foreground PowerShell terminal, inspect the credential-free disclosure:

```powershell
& 'C:/Users/doubl/AppData/Local/Programs/Python/Python312/python.exe' -I -B 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_connection.py' plan
```

For the user-operated connection test, after host/Quantower readiness:

```powershell
& 'C:/Users/doubl/AppData/Local/Programs/Python/Python312/python.exe' -I -B 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_connection.py' start
```

Review the displayed kehi:TradeDesk.RithmicBridge0.1.0/SDK13.7 identity, MD127.0.0.1:3010/IH127.0.0.1:3012, encodings4, CME NQZ6+ESZ6 and frozen ten-minute history window. Administrative/license/logger traffic can be external. Type RUN, then enter both matching host MD username and password at hidden local prompts. No credentials in argv/environment/config/files/browser/credential store; managed/SDK memory and internal logging are not secrecy guarantees. Keep terminal and raw SDK logs private; no log sharing/email is authorized. Non-foreground input refuses before prompts/capture. Existing bounds, single owner and at-most-two transient restarts remain; ForcedLogout/auth/terminal errors stop. Never clear owner rows/locks or increase limits to force recovery.

**Bounded simultaneous acceptance, not yet performed:**

1. Before TradeDesk joins, establish Quantower is connected through Use RTrader and receiving changing trades/BBO for the exact contract while R|Trader Pro remains connected. Record only public observations/time; omit credentials/account identifiers.
2. Start the TradeDesk recorder. In the shared workspace select the Rithmic NQZ6/ESZ6 source. Open the chart's **View settings · chart controls and panel actions** and choose **Follow live**. Open **Workspace lifecycle and connection diagnostics** to inspect state/checkpoint/history. Connected/login-complete is emitted only after both SDK MD/IH LoginComplete flags and bounded history/image completion; it is not TS conformance evidence.
3. Observe both clients at roughly30seconds,2minutes and5minutes after TradeDesk joins. PASS requires Quantower continuously connected and receiving new market observations, TradeDesk connected with fresh publication/usable current quotes and an advancing committed checkpoint, and R|Trader Pro's host MD still connected. Record contract, observation times and changes in both clients; instantaneous prices need not match due to asynchronous sampling. Record both history RpCodes/row counts/missing slots; the active ten-minute continuous window should yield10slots, while sparse/quiet history needs explicit interpretation. Any eviction/ForcedLogout, reconnect or loss of data makes clean coexistence acceptance fail or inconclusive. Do not automatically retry other platforms, change networks/protections or infer a Tailscale cause.
4. At five minutes stop only TradeDesk using its workspace Stop Rithmic button (under lifecycle/connection diagnostics) or Ctrl+C in the recorder terminal; browser close is not Stop. Wait for its final stopped/checkpoint/cleanup summary. Check Quantower and the host continue receiving data for another30seconds, then reopen TradeDesk recorded replay and verify retained bars. Cleanup-returned/childExit0 are local evidence, not provider-confirmed logout. Leave the host and Quantower running; failure evidence stays local for review.

A TradeDesk-only run while Quantower is absent can check that client but **cannot satisfy this acceptance**. No simultaneous result is inferred from offline checks. No account/order action, purchase, session eviction, security/network change, secret-store lookup or communication is part of the procedure. RAPI conformance/rights/fees and historical gaps/exceptions remain pending.

Normal offline launch remains available in its own terminal:

```powershell
& 'C:/Users/doubl/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe' 'C:/Users/doubl/Projects/TradeDesk/scripts/start-workspace.mjs' --serve-built --port=8740
```

This serves the offline workspace at /, hides recorder reports/history and disables live controls. Do not launch a duplicate if the existing8740 desk is already running. --serve-built uses the existing verified assets; omit it only when an ordinary offline frontend build is wanted, not to rebuild the SDK. Mixed shared/isolated acceptance/history flags fail early.

Offline evidence:35 guarded Python,17 relevant Node and11 isolated Playwright groups passed; syntax/whitespace passed. Browser checked meaningful page/no overlay, clean console, actual mode-control interaction, synthetic data and stopped recorded108-bar reopen. No physical-monitor or live coexistence acceptance. Report/backups in runtime/rithmic-shared-host-restoration/; screenshots/checks in C:/Users/doubl/.codex/visualizations/2026/10/10/01a12333-7f72-7112-8341-39d44e268446/shared-host-qa/. Rollback can restore the backed-up recorder/launcher/test source and prior public config comment, re-disabling activation while retaining all binary copies and historical recordings; no deletion is required. No commits/pushes.

<a id="rithmic-shared-host-review"></a>
## Current Rithmic operation — existing R|Trader Pro shared-host path; stop for review — October 9, 2026

**STATUS: PARTIAL.** Required arrangement: R|Trader Pro owns the market-data login with Allow Plugins enabled; Quantower uses Use RTrader; TradeDesk is another local plugin client of that same host. The user's established Quantower setup is the reference, not evidence that TradeDesk is currently connected. Quantower's [official instructions](https://help.quantower.com/quantower/connections/connection-to-rithmic) document Use RTrader and a running plugin-enabled host. TradeDesk has its own bounded historical plugin/integration success; it does not consume Quantower's socket or automatically inherit Quantower's integration. [Current evidence/barriers/stop](STATUS.md#rithmic-shared-host-review).

**Hold the direct alternative:** scripts/rithmic_protocol/Start-PhidiasConnection.ps1, engine/rithmic_protocol.py, config/rithmic_protocol.json and runtime/rithmic-protocol/bundle remain preserved. **Do not run Start-PhidiasConnection.ps1 -Connect.** The earlier direct launch and network comparison below are historical, superseded proposals, not queued actions. That client opens remote ticker/history plant sessions and currently makes no data requests or hub attachment; it is not the shared-login route. No direct URL-to-localhost/port4001 substitution is proposed. Test conformance and unchanged SampleOrder remain separate and inactive.

**Reuse the existing path:**

R|Trader Pro host -> official SDK13.7.0.0 bridge -> foreground Python owner -> runtime/rithmic-live/events.sqlite + snapshot.json -> existing hub /api/rithmic/state, /events and /history -> workspace chart/watchlist/Follow live and retained replay. TradeDesk needs no runtime dependency on V2/V3 or Quantower. Worker.cs sets both MD/IH encodings to4, then uses REngine.login with MD127.0.0.1:3010 and IH127.0.0.1:3012 and empty TS/PnL points. These are documented SDK plugin parameters, not generic WebSockets. The [local official SDK guide](runtime/rithmic-baseline/vendor/13.7.0.0/doc/html/programmers_guide.html#pg_plugins) requires host MD credentials to match and explains that the plugin environment does not select a remote data system. The retained public constructor config is Test/Orangeburg administrative context; actual MD/IH data comes from the existing host's market-data System/gateway. Do not silently rewrite these proven settings to the direct port's System/address. Administrative/license/logger IO can still be external; no loopback-only claim.

Bridge identity remains kehi:TradeDesk.RithmicBridge /0.1.0. Existing scope is CME NQZ6+ESZ6 trades/BBO, ten-minute one-minute-bar backfill and aggregator-gated DBO. Inspected SDK calls are login, subscribe, isThereAnAggregator, subscribeDbo, rebuildDboBook, replayBars, unsubscribe/unsubscribeDbo, logout and shutdown: no account/order-submission calls. DBO order identifiers are market-depth data, not trading actions. Historical contracts are recorded evidence, not a new execution proposal. Existing foreground hidden credential handoff/private IPC, single recorder owner, bounded queues/history, at-most-two transient restarts and terminal-error stops are retained engineering behavior; no automatic agent restart. SDK/managed memory and internal logging remain sensitive; no credential arguments, credential copying, store access or raw-log sharing is approved.

**Smallest restoration proposal, not executed:**

1. Restore only rapiplus.dll, TradeDesk.PluginProbe.Policy.dll, TradeDesk.RithmicBridge.exe, TradeDesk.RithmicBridge.exe.config and TradeDesk.RithmicBridge.Worker.dll into the absent runtime/rithmic-live/bin. Their preserved retired copies and Phase2 archive copies match all five manifest hashes. Preserve both copies and recording; leave conformance executables/probes retired. Do not invoke the retired build script or reconstruct the SDK.
2. Re-enable the existing manual start branch in scripts/rithmic_connection.py within approved shared-host scope. Its current early retirement refusal makes all later readiness/credential/recorder code unreachable. Retain no direct data fallback, private foreground credentials and explicit disclosure. Correct the candidate config's stale comment saying IH is omitted; the integrated worker already uses IH3012. Public setting changes are unnecessary.
3. Add an explicit shared-recorder workspace launch selection. Ordinary scripts/start-workspace.mjs currently forces TRADEDESK_WORKSPACE_OFFLINE=1: hub.mjs hides recorder reports/history and workspace.ts disables Start/Stop, polling and Follow live. Use their existing non-isolated recorder integration in the selected mode; keep ordinary offline and isolated acceptance behavior unchanged. The hub itself still holds no SDK/credentials or provider login. Recorder restoration alone cannot make the default offline workspace live.

Before any future connection proposal: verify these restorations offline, serve/reopen retained normalized observations through the existing hub/UI, and verify no source introduced TS/order/direct-MD fallback. A later separately authorized action can check local host listeners3010/3012 and the host's selected MD System/gateway without collecting credentials; do not infer current readiness from the October5 host screenshot. Keep Quantower's shared login intact and never force session contention. No new paid entitlement, host reconfiguration or platform shutdown is part of this proposal. Before future restoration, back up changed source; rollback can reinstate the manual retirement guard and offline launch selection while retaining all binary copies and evidence. No activation or rollback is performed now.

**Historical acceptance and limits:** [first prints/BBO](docs/PROVIDER_ADAPTERS.md#plugin-first-observation), [ten-minute history](docs/PROVIDER_ADAPTERS.md#plugin-history-observation), [integrated live/Stop/reopen](STATUS.md#rithmic-integration-package). Current read-only normalized evidence still shows719145 committed rows, zero owner rows, stopped/operator-stop and108 bars per contract; both histories10rows/0missing/RpCode0. Size/mtime unchanged. Five bridge artifacts plus four source/archive pairs passed hash checks; no assembly/SDK was loaded. Report/backups: runtime/rithmic-shared-host-review/. Current R|Trader Pro/Quantower connectivity, full-session/finality/lossless-depth/recovery/entitlements/fees and provider-confirmed logout remain unknown. Retain the two historical gaps, pending RAPI conformance and S00/Chrome exceptions; no PASS or conformance approval follows.

**STOP for review.** This operation updates only STATUS.md/RUNBOOK.md and local preservation/evidence records. No code activation, rebuild, credentialed/provider run, process control, session eviction, network/security change, purchase, deletion, external communication, commit or push. If a later approved shared-host attempt fails, first distinguish host/plugin readiness, MD/IH login, recorder ingestion and UI mode using bounded evidence. RAPI's October9 R|Trader Pro access/VPN/firewall/alternate-network questions remain in troubleshooting; an alternate network requires separate scope and VPN-route verification, not an automatic hotspot run or disabled protection.

<a id="phidias-protocol-preparation"></a>
## Preserved direct Phidias R|Protocol alternative — paused, not the shared-login route — October 9, 2026

**STATUS: PARTIAL.** Latest user scope is V2's Phidias data-only path. Do not launch Test/.NET conformance or the preserved SampleOrder in response to this handoff. [Checks/current stop](STATUS.md#phidias-protocol-preparation), [public reference evidence](docs/PROVIDER_ADAPTERS.md#phidias-protocol-preparation). Source/reference credentials and raw logs were not read. No login has been run by the agent.

Public configuration is config/rithmic_protocol.json: System **Rithmic Paper Trading**; SDK URL **wss://rprotocol.rithmic.com:443**; app **ttdv2_data_only / 0.1.0**; infrastructure **ticker1 + history3**. These preserve V2's documented Phidias values and actual capture defaults. No Test substitution, TradingSystem, account selection, order, contract, side or quantity. Launcher connects both data plants only; no market-data subscriptions or historical requests are issued. Their delivery and hub integration are later work, not acceptance from idle login.

Ordinary Windows PowerShell5.1, no admin or policy/registry override. This safe check imports the verified independent SDK and creates its local TLS context, without credential input, SDK client construction, discovery or any network:

~~~powershell
& 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe' -NoProfile -File 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_protocol/Start-PhidiasConnection.ps1' -Check
~~~

Expected output begins with R|Protocol / Rithmic Paper Trading / rprotocol.rithmic.com:443; ttdv2_data_only / 0.1.0, then the ticker/history boundary and an offline bundle/import/TLS check pass. It ends with PREVIEW ONLY: no credentials read or provider connection. Separate execution approval required for -Connect. Omitting both flags previews without SDK imports. Both5.1 and7 safe checks actually passed during preparation.

Historical direct credentialed command, retained only for provenance — **do not run; paused alternative, superseded by the shared-host plan above**. Ordinary PowerShell5.1/no admin:

~~~powershell
& 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe' -NoProfile -File 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_protocol/Start-PhidiasConnection.ps1' -Connect
~~~

Enter the Phidias login ID and password at the application's two hidden console prompts. Neither goes in argv, PowerShell variables, environment, config or files; no keyring access or import from V2. No redirected input/getpass fallback. Strings still exist in process/SDK memory; no erasure guarantee. Keep the terminal private. Another concurrent session with this same login may be evicted (V2 documents this); launcher does not inspect/stop existing processes or tasks. Operator must account for an existing feed before approving another login.

Expected success evidence is **LOGIN_COMPLETE plant=ticker rpCode=0**, **LOGIN_COMPLETE plant=history rpCode=0**, then **CONNECTED_TICKER_AND_HISTORY** in timestamped public JSON records. Both matching ResponseLogin11 results with success code and a valid negotiated heartbeat are required. Socket-open, one plant or exit0 alone is insufficient. These are Protocol plant logins, not .NET TradingSystem LoginComplete or conformance approval. Session waits for Ctrl+C; no supervisor/deadline/hotspot automation. A broken/failed/forced-logout/uncertain connection clears confirmation and emits CONNECTION_NOT_CONFIRMED, then cleans up and exits without reconnecting. Ordinary Ctrl+C requests logout and socket close. LOGOUT_SENT_NOT_ACKNOWLEDGED and LOCAL_CLEANUP_COMPLETE are explicitly local evidence, not a server logout acknowledgment; a second interrupt/forced termination is unconfirmed cleanup.

Only public event/plant/code/error-type records are written to runtime/rithmic-protocol/runs/<UTC-GUID>/status.jsonl. No packet dump or raw SDK log collector. SDK/WebSocket logging is suppressed because SDK exception/debug formatting can include credential-bearing login requests. Do not enable raw SDK logging or share terminal/logs without separate scope; no collection/printing of environment values or credentials.

Transparent adaptations from V2/SDK: fixed reviewed public config; hidden direct credential input instead of keyring; independent hash-verified copied bundle and isolated Python imports; construct two plants only instead of SDK's broad client/delegation; validate data requests/account fields again at serialization/send; fail on rejected/uncertain login, forced logout, receive/process/heartbeat errors; suppress sensitive raw logging. SDK auto-reconnect/resend and repeated requests are disabled for a single diagnostic attempt. The original SDK30-second request timeout,0.1-second plant delay, server-negotiated heartbeat cadence, WebSocket ping60/50 and TLS validation remain. SDK's5-second cleanup budget is applied separately to logout-send and socket-close so each uncertainty is reported. Receive queues await messages directly instead of SDK's0.1-second polling; decoding failures now end the run instead of continuing silently. These are documented application adaptations, not vendor requirements or modifications to SDK files.

Already prepared offline bundle: runtime/rithmic-protocol/bundle, seven existing cached distributions: async-rithmic1.6.2, pattern-kit2.0.0, websockets14.2, protobuf4.25.9, pytz2026.4, tzlocal5.4.4, tzdata2026.4. No installer, dependency upgrade/download or environment copy. Existing Python is C:/Users/doubl/AppData/Local/Programs/Python/Python312/python.exe. The launch needs only TradeDesk plus that interpreter, not V2/V3 or the cache. Licenses and per-file hashes are retained; future fresh-host provisioning requires its own scope. build_bundle.py consumes only explicit local public wheel artifacts, never invokes uv/pip and refuses overwriting a bundle. Normal hub/offline transports are unchanged and do not import this SDK.

Historical direct-network diagnostic proposal is **withdrawn from the current action queue**; retain these troubleshooting limits only. Do not repeat blindly or infer a firewall/Tailscale cause. Any otherwise-identical hotspot run requires separate approval, changing only external network path and keeping protections/settings/credentials identical. Check the effective route at that time: a VPN preserving the same egress, DNS or subnet path can make hotspot inference ambiguous. Prior read-only Tailscale result (no selected exit node) is insufficient to settle all route behavior. RAPI's October9 R|Trader Pro access/VPN/firewall/different-network questions remain relevant troubleshooting; no disabling protections is approved. The earlier .NET Test failure and a Phidias Protocol result compare different systems/transports and cannot identify one causal variable.

Historical source/docs are preserved in runtime/rithmic-protocol-port/preservation; no deletion/process stopping. To withdraw this preparation, leave the new launcher unused and the bundle in place; do not reactivate retired paths. Current review stop, pending separate conformance gate and S00/Chrome exceptions remain. No external communications, log sharing, commits or pushes.

<a id="rithmic-phase3-preparation"></a>
## Current Rithmic operation — connection-only Phase3 prepared; execution not approved — October 9, 2026

**STATUS: PARTIAL.** User corrected the goal to RAPI's October6 application connection/conformance observation. This supersedes the earlier SampleOrder Test-order/two-leg proposal below. Official SampleOrder remains unchanged and separate; no Test contract, exchange/side, account selection or order is needed here. [Current implementation/checks](STATUS.md#rithmic-phase3-preparation), [SDK documentation and correspondence](docs/PROVIDER_ADAPTERS.md#rithmic-phase3-preparation). Historical archives/retired entrypoints/evidence remain preserved.

Run this **usage-only** command in an ordinary user Windows PowerShell5.1 terminal, no administrator required. All command paths use forward slashes. No registry, execution-policy or protection change/override:

```powershell
& 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe' -NoProfile -File 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_baseline/Start-OfficialSampleOrder.ps1' -UsageOnly
```

Expected complete successful output:

```text
SampleOrder user password exchange symbol [B|S]
Usage-only exit0; no so.log created. Provider/order execution remains unavailable.
```

The inspected vendor noargs path returns before SDK engine construction/login/order functionality. The existing usage-only launcher is unchanged. Success outside tools shows the script can run under that ordinary terminal's context; it does not by itself prove which sandbox component caused the previous restriction. If AuthorizationManager/registry access is denied again, retain that error and stop: that establishes an outside-tools restriction too, not its cause. Other errors require stage-specific interpretation. Do not use execution-policy bypass, policy setters, elevation or registry edits as a workaround. Neither output diagnoses the earlier SDK transport failure. Normal-user5.1 result is pending.

New application's **safe preview** command (no executable/SDK/credentials/run directory):

```powershell
& 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe' -NoProfile -File 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_baseline/Start-ConformanceConnection.ps1'
```

New application's exact **future connection command — show for execution review only; do not run under preparation authority**:

```powershell
& 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe' -NoProfile -File 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_baseline/Start-ConformanceConnection.ps1' -Connect
```

First proposed session, once separately approved:

| Setting | Exact proposed value/behavior |
|---|---|
| System / gateway / domain | Rithmic Test / Orangeburg / `rithmic_uat_dmz_domain` |
| AppName / AppVersion | `kehi:TradeDesk.RithmicBridge` / `0.1.0` |
| SDK / runtime | Verified RApiPlus.NET13.7.0.0, existing Framework4.7.2 target/AnyCPU build |
| TS login | `login_agent_opc`; default environment key (empty string), privately entered Test trader login/password |
| MD / PnL / history | All connect points and credentials omitted; no MD LoginComplete expected |
| Accounts / subscriptions / orders | None requested or selected; no order API call/submission path; **zero orders** |
| Network/protections | This same PC's current network; inherit environment; VPN/firewall/certificate/security settings unchanged |
| Duration / stop | No deadline; after confirmed TS login, remain connected until user Ctrl+C requests logout then shutdown |
| Notification | User notifies RAPI while confirmed connected; this application sends no email/message and does not infer approval |

Exact supplied .NET Test parameters (parameter file17.9.0.0; SDK13.7.0.0 remains distinct):

```text
DmnSrvrAddr=rituz00100.00.rithmic.com:65000~rituz00100.00.rithmic.net:65000~rituz00100.00.theomne.net:65000~rituz00100.00.theomne.com:65000
LicSrvrAddr=rituz00100.00.rithmic.com:56000~rituz00100.00.rithmic.net:56000~rituz00100.00.theomne.net:56000~rituz00100.00.theomne.com:56000
LocBrokAddr=rituz00100.00.rithmic.com:64100
LoggerAddr=rituz00100.00.rithmic.com:45454~rituz00100.00.rithmic.net:45454~rituz00100.00.theomne.net:45454~rituz00100.00.theomne.com:45454
```

No C++ environment/certificate-file requirements or legacy pre12.1 administrative connect-point property are imported. Official SampleOrder's original logger ordering stays unchanged; this separately authored application uses the supplied parameter file ordering. No endpoint configuration/DNS reachability or Rithmic availability has been probed in preparation.

Login sequence verified against bundled primary SDK documentation: define administrative and session callbacks; populate REngineParams; construct REngine; call `login(callbacks,"","","","","",user,password,"login_agent_opc","","","","")`; wait for asynchronous **session** `AlertType=LoginComplete`, `ConnectionId=TradingSystem`, RpCode0. The application prints UTC public alert type/connection/code only. A connection-open alert, admin login, MD login, RpCode0 alone or process exit0 is insufficient. Expected success disclosure:

```text
<UTC timestamp> SESSION AlertType=LoginComplete ConnectionId=TradingSystem RpCode=0
TS LOGIN COMPLETE: connected for RAPI observation; conformance approval remains pending. Notify RAPI yourself while this session stays connected. Ctrl+C stops it.
```

Remain in that session for the user/vendor observation, with no order or market-data activity. Broken/closed/failed/forced logout/quiet heartbeat/recovering TS state clears confirmation and prints `TS CONNECTION NOT CONFIRMED`; do not present stale success as continued connection. SDK can recover internally; only a fresh qualifying TS LoginComplete restores confirmation. No wrapper retry or automatic alternate-network attempt. On user Ctrl+C, application attempts logout then shutdown; either failure reports incomplete/unconfirmed cleanup. Hard close/forced termination is not cleanup proof. Stop/console behavior and actual SDK connection remain runtime acceptance gates; there is intentionally no timeout/watchdog to guarantee a bounded exit.

Launcher adaptations are only preview/explicit `-Connect`, build/source/copy hash guards, fresh adjacent EXE/config/SDK run directory, EXE CWD/caller restoration and private-log warning. Credentials are hidden console input in the application (Test trader login when required for FCM/IB), never process arguments or PowerShell variables. No actual credentials/environment values are read in preparation; no environment enumeration/filter/override, registry/policy changes, custom deadlines, supervisor or log collector. SDK log `conformance.log*` under `runtime/rithmic-baseline/conformance-connection/runs/<UTC-GUID>/` can contain inherited environment secrets and session/account details. Managed credential strings cannot be guaranteed erased. Keep terminal/raw logs private; no sharing/redaction/transmission is authorized. Launcher exit0 is not approval or provider logout proof.

Offline build: `scripts/rithmic_baseline/Build-ConformanceConnection.ps1`, existing csc + explicit4.7.2 references, original SDK/startup config, no new dependencies/restore. It refuses existing output. Build source/output hashes are in `runtime/rithmic-baseline/conformance-connection/build-manifest.json`. Initial generated build and manifest are retained as `bin-pre-review/` and `build-manifest.pre-review.json`, separate from final `bin/`. These are generated preparation artifacts, not a changed vendor sample. Source/document backups and checks stay ignored under `runtime/rithmic-baseline/phase3-preparation/`; no excluded raw logs or secrets are copied.

Sequential troubleshooting if the first session fails:

1. Retain failure stage/UTC public alerts and private raw logs; do not share them automatically. Ask for user evidence of current R|Trader Pro **Rithmic Test** access; historical successful access does not verify current SDK access. Do not disable VPN/firewall/security settings to satisfy RAPI's October9 question.
2. Before proposing an alternate-network run, stop/resolve the original session and document local cleanup status; do not create concurrent observation sessions. Present a separately approved, otherwise-identical session using the same PC/build/configuration/Test login/current terminal environment and unchanged protections on a user-selected hotspot. Only network attachment changes; no Test orders in either leg. Confirm with the user whether VPN routing keeps the same remote egress: if so, hotspot changes the local access link but may not provide a genuinely different external path. Split routing/endpoint selection/timing can also confound inference; no route state is assumed here.
3. Current network fails / approved hotspot succeeds: supports a path-dependent difference at those times, not a particular firewall/router/provider fault. Both fail at the same stage: alternate attachment demonstrated no benefit; local SDK/OS/protection, credentials/session and provider endpoint remain candidates. Different failure stages: retain each stage, no single-cause conclusion. If current network succeeds, **do not run hotspot**: keep the session connected for RAPI observation. If an approved later session succeeds, likewise stop diagnostics and preserve it for observation. Never infer conformance approval from either success.

**STOP after preparation.** No `-Connect`, credentialed SDK construction/login, network/security change, process stopping, log sharing, email, dependencies, unrelated edits, commit or push. Phase2 exclusions, archives/retirement, recordings/layouts/Schwab/shared ownership boundaries and unresolved S00/Chrome exceptions remain in force.

<a id="rithmic-baseline-phase2"></a>
## Current Rithmic operation — Phase2 offline baseline; provider tests gated — October 9, 2026

**STATUS: PARTIAL.** [STATUS](STATUS.md#rithmic-baseline-phase2) owns current acceptance and stop; this supersedes historical Rithmic execution handoffs below. Approval covered archive/retirement/offline compilation and inspected usage only, not connections, orders, network/security changes or communication. All relative paths in this section are inside `C:/Users/doubl/Projects/TradeDesk`.

Archive: `runtime/rithmic-rebuild/archive/20261009-phase1/`. The name comes from the reviewed Phase1 plan; its creation occurred only after Phase2 approval. `source/` stores102 source files, including all79 initially modified/untracked files; `runtime-binaries/` stores28 small files. `manifest.json` records paths/sizes/SHA256, source preservation baseline,11 protected runtime fingerprints and excluded/retained evidence. `worktree.patch` preserves included tracked changes; `index.patch` preserves the initially empty staged diff; untracked files are actual source copies. Every copy was verified and independently re-read before retirement. This archive is local on the same disk, not a disaster-recovery backup. No bulk market data copy or credentials/.env/log copy.

Exact retired paths (renames only, original bytes retained):

| Previous entrypoint directory/file | Retained renamed directory/file |
|---|---|
| `runtime/rithmic-live/bin/` | `runtime/rithmic-live/bin.retired-20261009/` |
| `runtime/rithmic-plugin-probe/bin/` | `runtime/rithmic-plugin-probe/bin.retired-20261009/` |
| `runtime/rithmic-plugin-probe/history-bin/` | `runtime/rithmic-plugin-probe/history-bin.retired-20261009/` |
| `runtime/rithmic-sampleorder-13700-unmodified/Start-OfficialSampleOrder.ps1` | `runtime/rithmic-sampleorder-13700-unmodified/Start-OfficialSampleOrder.retired.ps1` |

`scripts/rithmic_connection.py start` and `scripts/rithmic_conformance.py start` refuse with exit2 before public configuration/credential/recorder/log/child startup. Valid `plan` actions remain offline; old `scripts/rithmic_bridge/build.ps1` throws before compilation. Related source/shared modules/policy checks are retained. Do not invoke renamed binaries or rebuild old probe projects as a workaround. No process was stopped; expected names were absent immediately before renames, with arbitrary renamed processes/provider logout unproven.

Excluded diagnostic/support files are preserved at these exact existing paths; no contents were read/copied in Phase2. Previously sanitized files/packages are conservatively retained outside the source snapshot too. No candidate among the79 changed source files required exclusion. Other evidence/runs are metadata-inventoried and retained in place. `.env`, credential and private-key files are outside the snapshot and were not accessed.

| Excluded path | Treatment |
|---|---|
| `runtime/rithmic-conformance-diagnostics/20261006T221351Z-11fc9c7f460f408ab6d29c9f4fd2a327/rapi.000` | Sensitive original; retain in place |
| `runtime/rithmic-conformance-diagnostics/20261006T225830Z-0da5d12be87b4e289abd0cec4f5ef319/rapi.000` | Sensitive original; retain in place |
| `runtime/rithmic-conformance-diagnostics/20261006T225830Z-0da5d12be87b4e289abd0cec4f5ef319/rapi.aux.cur.txt` | Sensitive original; retain in place |
| `runtime/rithmic-sampleorder-13700-unmodified/runs/20261008T152826Z-e3f5479d6d8c4e9ab2dbae156c9a2602/so.log.000` | Sensitive original; retain in place |
| `runtime/rithmic-sampleorder-13700-unmodified/runs/20261008T194436Z-9cf7666d91594f1fa3a8e0222a57092a/so.log.000` | Sensitive original; retain in place |
| `runtime/rithmic-support/sampleorder-two-environment-entries-only/so.log.000` | Support copy; retain in place |
| `runtime/rithmic-support/sampleorder-two-environment-entries-only/SampleOrder-official-log-two-environment-entries-redacted.zip` | Support package; retain in place |
| `runtime/rithmic-support/sampleorder-corrected-launch-20261008/SampleOrder-official-corrected-launch-20261008T194714Z.zip` | Support package; retain in place |
| `runtime/rithmic-support/20261007-existing-capture-sanitized-review.zip` | Support package; retain in place |
| `runtime/rithmic-support/20261007-existing-capture-sanitized-review/rapi.standard.sanitized.txt` | Sanitized review copy; retain in place |
| `runtime/rithmic-support/20261007-existing-capture-sanitized-review/rapi.aux.sanitized.txt` | Sanitized review copy; retain in place |

Baseline paths:

- `runtime/rithmic-baseline/originals/`: verified .NET13.7 ZIP, Protocol0.87 ZIP and Test_Orangeburg parameter file; originals in Downloads remain unchanged.
- `runtime/rithmic-baseline/vendor/13.7.0.0/`:527 individually verified unmodified kit files. The Protocol ZIP is not extracted or used to implement this .NET connection.
- `runtime/rithmic-baseline/sampleorder/bin/`: unchanged SDK/startup config and newly compiled `SampleOrder.NET.exe`, all adjacent for vendor-required EXE CWD.
- `runtime/rithmic-baseline/sampleorder/build-manifest.json`: exact compiler/reference arguments, source/output hashes and build adaptation.
- `runtime/rithmic-baseline/usage-path-inspection.json` and `checks/`: source inspection, actual usage/retirement checks,74 Python test results, retained scratch and preservation verification.

Build adapter is `scripts/rithmic_baseline/Build-OfficialSampleOrder.ps1`:installed `C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe`, explicit existing Framework4.7.2 mscorlib/System reference assemblies, optimized AnyCPU/TRACE, exact official source/assembly information and SDK. This drives csc directly instead of the vendor ToolsVersion15 project through the available legacy MSBuild; official project remains untouched. No restore/install/SDK execution occurs during compilation. Project-level deterministic-build behavior is not claimed; new executable hash differs from the historical local build and is recorded. Build refuses an existing output directory; do not delete output to rerun it.

Launcher `scripts/rithmic_baseline/Start-OfficialSampleOrder.ps1` currently supports only `-UsageOnly`; default invocation refuses before executable/credentials. Inspection of official `Program.Main` found `args.Length < 5` returns before callbacks/REngine/login/orders, with no Program static initializer. The approved usage check passed. Adaptations are hash guards, EXE CWD with caller-directory restoration, zero arguments and output capture for exact usage/exit validation. Environment is inherited normally; no environment allowlist/overrides, credentials, custom deadlines, watchdogs or supervisor. No credentialed-launch helper is implemented at this review stop.

Copy-ready **usage-only** command, ordinary PowerShell, no admin required:

```powershell
& 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe' -NoProfile -File 'C:/Users/doubl/Projects/TradeDesk/scripts/rithmic_baseline/Start-OfficialSampleOrder.ps1' -UsageOnly
```

WindowsPowerShell5.1 parsed all3 scripts, but tool-host `-File` failed AuthorizationManager; its policy query reported denied registry access. Do not alter execution policy/security to work around this. Normal user5.1 execution remains an acceptance gate. Available PowerShell7.6.5 successfully ran build and usage/default-refusal checks with no policy override. Expected usage is `SampleOrder user password exchange symbol [B|S]`, then usage-only exit0/no so.log. No independently instrumented network observation was performed. This command neither connects nor tests credential validity. The sample itself remains direct Test/Orangeburg MD `login_agent_tpc` + TS `login_agent_opc` with `SampleOrder.NET / 1.0.0.0`; do not prefix or silently adapt it for app conformance.

Rollback, only if separately requested: preserve any subsequent edits first; verify the source archive and retirement manifest; restore only approved changed files from `source/`; reverse the four named renames only when destinations are absent and no relevant process is active. The new baseline can remain inert in place. No deletion/reset, bulk source overwrite, provider restart, legacy task change or credential restore is part of rollback. Restored old tests/code are historical source state, not newly authorized runtime behavior.

Proposed next diagnostic comparison — **not approved or run**:

1. On this same PC, use the same new SampleOrder build for one current-network leg A and one user-selected phone-hotspot leg B. Changed factor is network attachment; keep sample/SDK/configuration hashes, ordinary terminal environment, Test credentials, exchange/contract/side and VPN/firewall/certificate protections identical. Each leg needs a fresh adjacent EXE/config/SDK run directory for sensitive logs; no reused logs, automatic retry or supervisor. Observe explicit MD and TS LoginComplete separately from order outcome. Record actual public selected endpoints because DNS/load balancing may differ across paths. No current VPN/firewall state is assumed; operator confirmation belongs to the later proposal review. If a VPN preserves the same remote egress, this is a local access-network comparison and cannot establish independent external egress.
2. A fails/B succeeds: supports a network-path-dependent difference at those times; does not identify the responsible router, security component, endpoint/backend or exclude timing/service variability. A succeeds/B fails: supports an adverse B-path difference; does not explain the historical A failure. Both succeed: transport works under both observed conditions; historical cause remains unresolved. Both fail at the same stage: no demonstrated benefit from alternate attachment; local OS/security/client, credentials/session conditions and provider endpoints remain candidates. Different failure stages: retain exact stages/alerts and do not collapse them into one cause. One plant succeeds/another fails is partial, not SDK login success. RpCode0 or exit0 alone is insufficient.
3. Each successful sample leg automatically selects the first Test account, subscribes orders/lists routes and can send one quantity1 DAY MARKET Test order. The pair therefore permits up to **two Test orders only if separately approved**, with exact currently available Test contract and side disclosed first. If order disposition or cleanup is unknown after leg A, stop for review before B. No live-account operation. Credentials would be entered privately by the user but become child argv/managed memory; raw SDK logs and console can expose inherited environment secrets, username/account/session details. No secrecy guarantee, transmission or permanent credential storage. Future launcher extension/raw logging exposure and temporary network attachment require explicit approval; no protection disabling is proposed.

This comparison addresses RAPI's alternate-network question. User-confirmed RTrader Pro Test login/agreements answer their access question historically, not current SDK access. The vendor's question about bypassing VPN/firewalls does not authorize that action. Sample success would still not fulfill our separate `kehi:` idle conformance/connected notification or approve the Phidias plugin route. Leave that separate session untouched until its applicable approval. **Stop after Phase2 for review.**

<a id="responsive-workspace-operation"></a>
## Current responsive workspace walkthrough — October 9, 2026

**STATUS: PARTIAL.** [Current handoff](STATUS.md#responsive-workspace-handoff) supersedes prior compact sizing instructions. Existing normal launcher builds actual dist, and the existing8740 offline listener currently serves workspace-DpEZZkJf.js. Reload the browser to load the change. No launcher restart is required for these frontend files; no running owner was stopped.

1. Preserve the current saved layout. Reload restores its existing arrangement. Choose Default arrangement explicitly only when you want the new allocation.
2. Source=Fixture equity, View=Chart; add Footprint, MBP ladder and Persistence heatmap. At1024×1000 the chart occupies the upper full-width group; the three analysis views share lower tabs. At1644×781 the chart is a full-height left column and the analysis views share a full-height right column. At1680×1100 chart/footprint sit above a wide heatmap, with420px ladder at right. Drag, resize, tab or pop out as usual.
3. Source/View, replay availability/play/pause/step/seek and quality/error status remain visible. Expand View settings for Instrument, Mode, timeframe, fit, overlays/profile/drawing and panel actions. Replay rebuild and pinned evidence contains repeated header/raw bar/revision details plus rebuild/raw evidence. Heatmap settings and scale and workspace controls remain accessible; collapsing them restores analysis space. Workspace lifecycle diagnostics now also contains the verbose source/fixture note.
4. Pop out ladder and heatmap. Their instrument/contract/view/identifier titles remain distinct and follow accepted source/instrument/view changes. Save/reload restores external intent docked; Reopen saved windows explicitly opens the two children. Existing named source/settings/cutoff/window behavior is unchanged.

Acceptance, PowerShell/no admin required by the commands themselves, installed tools only:

```powershell
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' .\scripts\browser_history.mjs --unit
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' .\scripts\browser_history.mjs --browser --headed --workspace --usability
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' .\scripts\browser_history.mjs --browser --headed --p02-tiles
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' .\runtime\design-review\20261009-responsive-workspace\browser-responsive.mjs after
```

The responsive driver uses fresh guarded source/profile/runtime, all three sizes and a pre-change snapshot from its evidence folder. Native screenshots, launcher logs, JSON and scripts remain ignored. Browser plugin unavailable; existing installed Playwright used. Physical monitor placement and a full process restart were not independently tested in this pass. Live-data readiness/conformance remains separate. Earlier S00 preservation and early S01 Chrome-egress exceptions remain unresolved, never PASS.

No providers, credentials, new dependencies, deletions, commits or pushes. Existing calculations/renderers, draggable/resizable panels, independent popouts/dynamic titles and storage/schema contracts are retained. Unrelated uncommitted work is preserved. Stop for review.

<a id="workspace-usability-operation"></a>
## Current workspace usability walkthrough — October 9, 2026

**STATUS: PARTIAL.** [Current handoff](STATUS.md#workspace-usability-handoff) owns this focused change. Existing loopback offline launcher/port rules remain [as documented](#normal-launch-routing-operation); no provider restart or new dependency.

1. In the normally launched offline workspace, select primary Source=Fixture equity and View=Chart. Add Footprint, MBP ladder and Persistence heatmap; optional MBO. Click Default arrangement. Desktop places chart/footprint above the heatmap, with ladder at the side and MBO tabbed with it. On a compact viewport, Default arrangement provides chart/ladder above full-width footprint/heatmap tabs. Resizing the viewport does not silently overwrite a saved layout.
2. Source, Instrument, View and replay/availability/quality status stay in each panel. Expand View settings for timeframe/fit/overlays/profile/drawings and return/remove actions. Expand Source, calculation and instrument evidence for verbose provenance/options/reference inspection. Replay rebuild and pinned evidence contains Replay from beginning and raw ordered evidence. Heatmap settings and scale contains bucket/price/cap settings. Convention and exact-evidence disclosures retain existing caveats and raw values.
3. Expand Workspace controls for comparisons, tab/split/focus, deliberate legacy replay linking, named layouts, tools and import/restore. Workspace lifecycle and connection diagnostics is below the dock; inactive offline provider controls remain there. Save workspace, Default arrangement, analysis-add and window actions stay in the main toolbar.
4. Pop out MBO and heatmap using Panel target and Pop out panel. Confirm titles/footer identify instrument, contract and view. Change Instrument or Source, then View: the same child title follows accepted context. Two identical instrument/view panels remain distinct via their stable identifier. Shared clock and independent panel source/settings behavior are retained.
5. Save workspace or expand Workspace controls and Save named. Reload the page; external intents restore docked. Use Reopen saved windows explicitly. Load named retains the named source/view/cutoff/settings/window intent. Closing one child and popping it out again leaves the other available. Saved manual/redocked layouts can still be narrow: choose Default arrangement explicitly, resize splits or use tabs/popouts.

Acceptance command, PowerShell/no admin required by the command itself, installed tools only:

```powershell
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' .\scripts\browser_history.mjs --browser --headed --workspace --usability
```

This creates a fresh test-owned mirror/profile/runtime and captures screenshots; it does not attach the current desk or provider state. --usability skips the harness's full process restart section. Repository parent/child guards, installed native compiler/browser trust limitations and startup deny proxy remain in force. No new packages or downloads. Browser plugin unavailable; guarded Playwright was used. Final25 workspace +19 heatmap +6 saved-layout cases;175 Node/type/build. Screenshot gallery under runtime/design-review/20261009-workspace-usability; [detailed evidence](docs/DASHBOARD_RESEARCH.md#workspace-usability-evidence).

No providers, credential access, new dependencies, commits or pushes. Rendering engines, calculations, model ownership, movable panels, independent windows, storage keys and v1/v2 saved-layout contracts are retained. Execution/removal linkage remains PAUSED / BACKLOG; live-data readiness/conformance is separate. Physical monitor placement and a full process restart were not independently tested in this run. Earlier S00 preservation and early S01 Chrome egress exceptions remain unresolved, never PASS.

User review next. Physical-monitor walkthrough, full process restart, full accessibility/performance/production gates remain open. Page reload/window reopening are not a full process restart test.

<a id="normal-launch-routing-operation"></a>
## Current normal launch correction and navigation checks — October 9, 2026

**STATUS: PARTIAL.** [Current evidence/handoff](STATUS.md#normal-launch-routing-fix) supersedes earlier claims that isolated acceptance established an unflagged normal launch. The real launcher had set workspace mode only for build children, while importing the hub in its unchanged parent. PID2008 therefore reported workspaceOffline=false and correctly served index-DPpducTV.js under that wrong mode. Root/workspace/bundle HTTP bytes matched current files: neither stale cache nor an unrelated/old listener caused this incident.

Corrected normal command, PowerShell/no admin/installed tools:

```powershell
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' 'C:\Users\doubl\Projects\TradeDesk\scripts\start-workspace.mjs'
```

Wait for **TradeDesk OFFLINE workspace READY: http://127.0.0.1:8740/**, then open that exact address. The launcher sets mode in its own process, preflights the port before build/runtime IO and reports READY only after hub bind. No global/persistent environment setting is needed. npm start/node server/hub.mjs remains the original direct legacy hub path; it is not this integrated launcher. Existing /index.html route remains available deliberately. Do not overwrite index.html, clear local browser storage or disable CSP to recover the workspace.

If8740 is already occupied, this attempt fails without starting another hub, rebuilding assets, reading runtime layouts or changing the listener. Save your desk and stop **only your own foreground TradeDesk launcher** with Ctrl+C, then retry; never terminate unrelated processes or silently choose a new origin. The user did this for PID2008 during this verification. Verify /api/health returns workspaceOffline=true and PID of the READY process; root should reference /assets/workspace-*.js, while /index.html deliberately references index-*.js. Health is a static hub diagnostic, not a provider-state request.

Actual normal-path acceptance (no acceptance namespace or inherited workspace mode), at8740:7 checks passed in s00-837635436. Fresh test-owned Chrome154.0.8037.98/profile/temp, startup deny proxy/DNS and GET-only browser interception; **actual repository/runtime/default installed build**, not a guard-confined source mirror. Three existing imported charts retained, then four analytical views added. Add analysis view/Pop out panel visible; MBO real child at160 showed bid3.75, child seek190 updated shared clock/bid2. Root and explicit /workspace.html loaded the same workspace-Cc9Pp4yY.js; old /index.html remained index-DPpducTV.js. Normal server layout hash before/after matched; no HTTP POST or application outbound/error. Current browser profile/storage was untouched. Public immutable fixture history and ignored build artifacts initialized as normal operation; providers/credentials/logs/recorder/ownership-lock paths were not used. Normal launcher and browser verification processes were stopped afterwards; rerun this command for your desk.

Guarded regressions stay separate:175Node/223Python,23 integration +90 existing browser cases; all regression descendants and storage confined to their owned namespaces. New checks remove harness flag injection, require health PID matching, test occupied-port failure before any build/layout/history writes, assert unchanged CSP and directly navigate workspace.html. Actual smoke's first navigation waiter incorrectly assumed one initial chart; it was corrected to retain/import your three charts and final7 cases passed. No component rebuild or feature change.

**In-app navigation investigation:** server HTTP200/static assets for /workspace.html were verified before correction; final direct navigation works in fresh standalone Chrome with unchanged protections. The existing in-app error tab could not be inspected: browser URL-policy rejection, allowed protocols http/https. No workaround through internal error URLs, raw CDP to that tab, alternate surface to inspect that error, disabled browser security or CSP weakening. That specific in-app cause/repair remains **UNVERIFIED**; do not treat standalone success as proof it is fixed. Main frame-ancestors remains none; only same-origin panel frames permit self. HTTP/CSP evidence does not prove which restriction caused the in-app failure.

Evidence: runtime/design-review/20261009-launch-routing/actual-8740-results.json, actual-normal-launch-output.txt, actual-8740-launch-conflict.txt, preservation-results.json; actual normal screenshots under runtime/acceptance/s00-837635436/artifacts. Current guarded source/evidence namespaces are listed in STATUS. All prior document bodies/unrelated uncommitted work preserved. Historical S00 preservation and early S01 egress exceptions remain unresolved. RAPI corrected logs user-sent October8, response pending. No providers, credentials, dependencies, spending, deletion, commits/pushes or next analytical slice. Full roadmap retained; linkage remains paused in backlog. Review stop.


<a id="workspace-integration-operation"></a>
## Current normal offline desk operation — October 9, 2026

**STATUS: PARTIAL.** [Current handoff](STATUS.md#workspace-integration-handoff) supersedes older action queues below. No provider restart. Corrected unredacted SampleOrder logs were user-sent October8; RAPI response pending. Proposed execution/removal linkage is paused in backlog.

One normal launch, PowerShell/no admin/installed dependencies only:

```powershell
Set-Location 'C:\Users\doubl\Projects\TradeDesk'
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' .\scripts\start-workspace.mjs
```

The foreground hub prints http://127.0.0.1:8740/; open it yourself in your normal browser. It is bound to loopback and exposes recorded/synthetic sources with provider actions inactive. Port conflict fails visibly; do not stop unrelated processes to free it. The legacy desk is /index.html. Existing saved layouts are not seeded/replaced. Public combined history stays under runtime/workspace-fixture-v1; differently pinned/corrupt histories are withheld and retained, not migrated or deleted. Generated build configs and old bundles remain ignored; no automatic cleanup. Different browser/profile/port means different local workspace storage.

1. Open http://127.0.0.1:8740/ in your normal browser. In the primary panel choose Source=Fixture equity (SYNTHETIC FIXTURE / shared replay), View=Chart. Existing recorded sources still work; OHLCV-only sources explicitly cannot supply depth or order identities.
2. Choose each of Footprint, MBP ladder, Persistence heatmap and MBO identities in the top New analysis view selector; click Add analysis view each time. Click Default arrangement; use the existing tabs/dividers, Panel target, Tab with primary or Split panel to arrange them. Each panel has independent Source/Instrument/View selection. All panels on the combined fixture share availability replay; the legacy Link checkbox applies only to legacy replay.
3. Select MBO identities then Pop out panel; repeat for heatmap. Move/resize the ordinary browser windows on your monitors. Each has Return to main. Seek160→170→190→200→230 for late change, gap, recovery, reset and new-stream observation; seek329→330 for the execution/chart correction. Play/pause/step from any fixture panel updates the same clock. These examples are independent, not execution/removal attribution.
4. Apply heatmap settings if desired; click Save workspace, or enter a name and Save named for a stable snapshot. Close the main desk, stop its foreground hub with Ctrl+C, and use the same launch command/browser/origin to reopen. Saved panels return docked; click Reopen saved windows to open the remembered children. Named snapshots use Load named. Browser popup permission may require a retry; panels remain recoverable.


Bounded proof:21 integration browser cases including two real Chrome popouts, source/instrument independence, shared availability/corrections, saved/named preferences and full normal-launcher build/hub/Chrome restart in owned storage;90 existing browser cases plus175 Node/223 guarded Python. Actual accepted child geometry was saved; requested moveTo was clamped by this test environment. Physical-monitor movement/placement and OS/browser shutdown/crash/power-loss scenarios beyond orderly page departure remain unverified. Compact redocking is crowded; choose tabs or reopen external windows. No real-data book/order provider binding or live replay.

Agent regression path remains scripts/browser_history.mjs --verify --headed --workspace (or --browser plus individual existing fixture switches); installed absolute Node above. Never raw test:phase4. Those tests create separate namespaces/profiles and enforce parent/descendant storage/network guards. They do not use your normal runtime layouts, provider state, credentials, logs, recorder files or Rithmic locks. Trusted installed Chrome/compiler are not an OS sandbox.

Permanent exceptions, never PASS: original S00 shared-runtime preservation remains unverified (transient shared ownership-lock acquisition was proven); early S01 Chrome bootstrap/background-egress uncertainty remains unresolved. No retrospective investigation or runtime repair. RAPI corrected unredacted SampleOrder logs were user-sent October 8; response pending; 719145 is historical. No restart or conformance approval implied.

Stop for user review after desk integration. No deletion/repair, provider activity, commits/pushes or next slice follows this command.


<a id="sampleorder-isolated-command"></a>
## Corrected USER-only official SampleOrder command - October8

The approved local launch correction is ready and offline verified; [scope/checks](STATUS.md#sampleorder-isolated-launch). Run once in a visible terminal:

```powershell
C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -File "C:\Users\doubl\Projects\TradeDesk\runtime\rithmic-sampleorder-13700-unmodified\Start-OfficialSampleOrder.ps1"
```

Prompts: Test exchange (defaultCME), future symbol (defaultNQZ6, previously observed/current listing not reverified), B/S, then hidden Rithmic TEST username/password. Vendor source/executable/config/SDK unchanged. The launcher copies runtime files together and uses that EXE directory as CWD. Child environment explicitly retains SystemRoot/WINDIR/SystemDrive/ComSpec, system-only PATH, dedicated TEMP/TMP, and existing OS/USERPROFILE/APPDATA/LOCALAPPDATA/USERNAME/USERDOMAIN/processor context. Nothing modifies persistent settings; isolation removes unrelated inherited variables only in this child and is not a proven fix or vendor requirement.

Sample logs MD+TS, chooses first returned Test account and can send ONE quantity1 DAY MARKET order. Credentials remain visible in child argv; raw so.log and sensitive console output stay local. Unbounded waits/no automatic retry; Ctrl+C does not prove SDK/provider logout. Report only login/order outcome and whether prompt returned, not credentials/raw dumps. Earlier bundled-pwsh command is historical. No credentialed execution by agent; no new raw-log inspection/sharing scope. Optional `-OfflineCheck` runs usage only without prompts/SDK constructor/network; this has already passed.

## Latest original-log review gate - October8

User-approved local inspection completed for the sole official sample run's so.log.000; [secret categories, safe diagnostics and unchanged hash](STATUS.md#sampleorder-log-review). Original has a nonempty API-key field and one opaque token-related value; do not manually attach it as-is. No recognizable plaintext Rithmic password found, but opaque-field secrecy is unproven. Targeted secret/personal-identifier redaction, preserving all diagnostic substance, is proposed; no copy/upload/email authorized yet. Earlier metadata-only instruction is superseded only for this inspected file. No retry/new execution or deletion.

<a id="sampleorder-result-files"></a>
## Latest SampleOrder result/files - October8

One approved user run was interrupted with Ctrl+C; user back at prompt15:32UTC. Reported ConnectionBroken on MD and TS, bothRpCode0. Read-only check found no SampleOrder.NET process; order status/provider logout unverified. Do not automatically repeat the command below.

Sensitive original, metadata verified only: `C:\Users\doubl\Projects\TradeDesk\runtime\rithmic-sampleorder-13700-unmodified\runs\20261008T152826Z-e3f5479d6d8c4e9ab2dbae156c9a2602\so.log.000`,14085bytes, createdOctober8 15:28:58.507UTC/last written15:29:03.908UTC. Contents not accessed; no sharing/deletion. Proposed next: explicit approval for local structure/secret-field review before any decision about vendor sharing. [Outcome and confidence](STATUS.md#sampleorder-user-result); normal recorder stopped. Older start procedure is a completed-run reference, not renewed run authorization.

<a id="sampleorder-user-run"></a>
## USER ONLY: approved official SampleOrder in Rithmic Test - October8

[Current approval/build/provenance and limits](STATUS.md#official-sampleorder-test). This is the untouched vendor sample, not TradeDesk conformance code; local launcher only supplies hidden inputs. Run once in a visible terminal:

```powershell
& 'C:\Users\doubl\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe' -NoProfile -File 'C:\Users\doubl\Projects\TradeDesk\runtime\rithmic-sampleorder-13700-unmodified\Start-OfficialSampleOrder.ps1'
```

The verified PowerShell7 executable path above avoids assumptions about the user's PATH. Launcher verifies vendor files/executable hashes, prompts exchange (defaultCME), future symbol (defaultNQZ6), sideB/S, then hidden **Rithmic TEST** username/password. CME/NQZ6 is a previously accepted explicit contract from existing integration config, not a newly verified current Test listing; ESZ6 is the other existing observed candidate. User can supply the intended available Test future; no instrument discovery/provider call is bundled. Use Test credentials, never Phidias/live credentials. Sample uses both MD and TS and the first returned account automatically; no account picker or second confirmation precedes its approved ONE quantity1 DAY MARKET order.

Raw logs stay under a fresh ignored runtime/rithmic-sampleorder-13700-unmodified/runs/<UTC-UUID> directory printed before credentials. No stored secret/argument echo in launcher; processargv exposure cannot be removed while preserving the sample CLI. Console dumps may show sensitive account/order values. Do not paste raw output/logs. No wait timeout/retry; normal completion calls logout/shutdown, but failed/early/interrupted paths may not. Ctrl+C interrupts locally without guaranteed provider logout; if launcher warns child may remain, do not launch a second copy—report that state before any additional process action. Exit0 alone is not login/order success because vendor catches errors and returns normally. Report only MD/TS login success/failure, order completion/rejection, returned prompt/exit and presence of logs. Raw-log inspection/sharing is NOT authorized by this Test-run approval. Normal TradeDesk recorder/hub/provider settings unchanged.

<a id="oct7-handoff"></a>
## Current operator handoff - October 7, 2026

The authorized AUX capture/reinspections and bounded TCP checks are complete; [exact evidence and correspondence](docs/PROVIDER_ADAPTERS.md#oct7-diagnostic-evidence) supersede earlier pending-capture/review/awaiting-reply instructions. Kevin sent diagnostics; RAPI now requests the RAPI log. This is not permission to send raw logs or start another capture. Kevin approved local sanitized-copy preparation and a second review October7; prepared files below passed independent privacy/context review. Kevin personally sent the correction with an attachment October7 16:11:44UTC; provider response pending. Further agent transmission remains unauthorized. Earlier preparation-pending statements are historical. No automatic execution of historical commands below. Recorder stays stopped719145; Slice3 unapproved.

For a new repo-scoped chat, use: "Read AGENTS.md, CLAUDE.md, PROJECT.md, STATUS.md, DECISIONS.md, RUNBOOK.md and docs/PROVIDER_ADAPTERS.md, starting with STATUS#oct7-continuity; inspect current Git status and preserve all uncommitted work. RAPI requested the log, but sanitized copies are locally prepared; consult STATUS for second-review result, and Kevin personally sent an attachment; provider response pending, further agent sharing unauthorized. Recorder stays stopped; Slice3 unapproved. Begin read-only, without log/credential/provider access, uploads, commits or restarts." Desktop-project creation alone does not guarantee chat-history continuity.

Prepared local files (ignored runtime; review only):

- `runtime/rithmic-support/20261007-existing-capture-sanitized-review/rapi.standard.sanitized.txt` —20877 bytes, SHA256be0e3cf3009186201716f9425074ab1abb687ef22771f8b8505ffcf9efc25d4e.
- `runtime/rithmic-support/20261007-existing-capture-sanitized-review/rapi.aux.sanitized.txt` —21226 bytes, SHA2569eb34aca532b9cce8406d9e6c4675eb2751bc54b0cc43c4528974a77dcd79c46.
- Same directory `sanitization-manifest.json` records source/output hashes, sizes, line counts and withholding counts; it is a local preparation artifact, not an approved attachment.

Originals remain unchanged under runtime/rithmic-conformance-diagnostics/20261006T225830Z-0da5d12be87b4e289abd0cec4f5ef319 (`rapi.000`, `rapi.aux.cur.txt`). Historical pre-send gate: copies/originals were not to be sent by agents without approval. Kevin subsequently personally sent an attachment; [verified metadata/limits](STATUS.md#oct7-continuity) are current. Further agent sharing remains unauthorized. Copies withhold all unrecognized fields and four opaque AUX maps; no perfect-secrecy or vendor-sufficiency guarantee. Independent second privacy/context review passed for local user review; consult [STATUS](STATUS.md#oct7-continuity) before handoff.

> Historical record through October6; superseded for current actions by [latest continuity](STATUS.md#oct7-continuity). Earlier pending capture/review/reply wording and commands preserve their dated context and confer no new authorization.

# Current conformance preparation commands

## Separate Test conformance handoff (user attempt failed; retry gated)

Latest state, October6 22:59 UTC: the authorized one-shot AUX capture and fresh-capture local inspection are completed. Standard14444-byte and AUX9080-byte logs were generated through22:59:15 UTC. Sanitized AUX evidence is a generic SDK device-error notification involving TsStreamEngine/login_agent_opc; standard evidence is generic ConnectionBroken before LoginComplete. Logger-address failure then success concerns ancillary logging, not a proven TS DNS failure. No specific transport code/cause was established. Preserve sensitive originals; no automatic retry, old-log scan, upload/deletion or TLS/network setting change. The start command below is a historical handoff reference, **not authorization for another run**. Next action: parent review of sanitized findings; separately authorized vendor follow-up may request the server-side connection reason. Normal desk remains stopped.

Current approved preparation: ONE fresh AUX capture, implemented/offline-tested; independent review pending before handoff. USER command after review: `py -B scripts/rithmic_conformance.py start --seconds 60 --local-sdk-log --aux-connection-log`. Confirm `TEST TS IDLE`, then `LOCAL SDK LOG`, then **`AUX CONNECTION LOG`**, then hidden Test credentials. Fresh printed basename under runtime/rithmic-conformance-diagnostics; SDK additional files have .aux in their suffix, alongside standard numbered logs. Child-only RAPI_ENABLE_AUX_CONNECTION_LOG=yes is set before first REngine; inherited sticky flag is removed in ordinary mode and parent/user/machine state is untouched. Logs may contain sensitive credentials/account/identity/session/endpoint data. One login, absolute startup15s recovery window,60s post-login maximum, no automatic retry/upload/deletion. All existing logs preserved. Inspect only this new capture locally and return sanitized findings; no agent provider run or credential entry. Default local/AUX logs remain off.

Latest user run, October6 22:52 UTC: corrected startup permitted initial TS internal recovery but reached login-timeout after15 seconds; no LoginComplete, cleanup returned/local pipes closed/exit2. Underlying break remains unknown. The one disclosed attempt is completed; no further retry/AUX capture is authorized. Parent's request to prepare one short auxiliary capture awaits user reply. Preserve deadline/default logging/recordings; normal desk stays stopped. No automatic execution of the historical commands below.

Current review gate: user approved **offline bounded initial TS startup recovery correction**, now implemented/tested; independent review pending. SDK can internally recover an initial TS ConnectionBroken until fixed15-second deadline started immediately before the single login call, with no Broken/Opened/marker deadline renewal. Constructor25s, login-call hard watchdog20s, parent startup55s/login-marker20s and existing cleanup bounds remain; terminal auth/owner/Stop/post-login break policies remain. No supervisor retry or new capture is authorized. Default logging remains off, normal desk stopped. Earlier vendor-only conclusion below is superseded by this documented lifecycle issue, not by a claim of successful recovery. Do not execute preserved start/capture commands until separate reviewed user handoff.

### Approved one local diagnostic capture and inspection (completed)

Latest actual state supersedes pending-capture wording below: user completed the single logged attempt and the authorized fresh rapi.000 was locally inspected.14039-byte capture confirms only generic "Connection broken"/TradingSystem before LoginComplete, without a specific TLS/socket/auth cause. Original sensitive file is retained. The single capture is completed and inspection authorization remains confined to it; do not automatically run again, scan old logs, attach/upload/delete or claim connected conformance. Next action is review of sanitized vendor technical facts/question; normal desk remains stopped. No local fix is proven.

User approved sensitive local capture/inspection at October6 22:05:10 UTC (Sentinel_303852c390d4819188054c42e7476010). Default logging remains off; the opt-in below is implemented and offline-tested, not yet user-run or independently accepted. After focused implementation review, **USER ONLY**, from repository root:

```powershell
py -B scripts/rithmic_conformance.py start --seconds 60 --local-sdk-log
```

Confirm `TEST TS IDLE`, then **`LOCAL SDK LOG`**, then enter hidden Test username/password. The terminal prints a fresh sensitive log basename under runtime/rithmic-conformance-diagnostics/<UTC-UUID>/rapi; SDK writes rapi.000 and possibly subsequent numbered files. Logged mode refuses longer durations or populated/redirected paths. One launch, no retry,60 seconds maximum after confirmed login; existing startup/login/cleanup watchdogs remain. Stop with Ctrl+C; returned SDK cleanup/local pipes are not proof of provider logout. SDK logs may contain credentials/identity/account/session/endpoint details; original files remain sensitive, with no guaranteed automatic redaction or byte cap. No upload, deletion, scheduled follow-up or normal-desk restart. SDK TraceSource remains off; default mode LogFilePath remains null. Capturing this run does not authorize conformance-connected claims if login fails.

User authorized **local inspection of only this fresh capture** to determine the connection error. Use a local parser and emit sanitized findings, not raw line dumps or credential/account values. Do not inspect old/unrelated logs. Preserve originals; no cleanup/deletion/upload is authorized. If no SDK file appears, report that fact rather than silently re-running. Offline verification:215 Python tests/33 focused tests, metadata compile, SDK-free log-path/lifecycle/classifier/queue checks and diff passed. Plan command `py -B scripts/rithmic_conformance.py plan --seconds 60 --local-sdk-log` discloses without reserving a folder or SDK execution.

Fourth user attempt after RTrader restart also failed unchanged. SDK LogFilePath can produce local rapi.000/numbered diagnostic logs; it is currently null by engineering privacy choice. No owned Rithmic SDK-style logs were found by metadata-only inventory. Local-capture proposal is **not enabled or authorized**: one short foreground attempt, new runtime/rithmic-conformance-diagnostics/<unique>/rapi basename, explicit sensitive-log opt-in, no upload/deletion and no retry. Raw logs may contain sensitive identity/account/session/endpoint context and credential exclusion is not proven. Log-content review/redacted copies need separate explicit authorization. Do not change log settings or run until user chooses and concrete implementation is reviewed; ordinary desk stays stopped.

Current stop after third failed attempt: same pre-login TradingSystem ConnectionBroken/RpCode0 plus unclassified-detail. User RTrader Test agreements/login prerequisite is confirmed; no local defect was proven by final static comparison. **Do not repeat identical SDK logins or widen raw logging.** Review the bounded technical facts/vendor question in PROVIDER_ADAPTERS before separately authorized human follow-up. No connected/leave-logged-in claim; successful TS login and conformance remain pending. Existing commands below are preserved reviewed handoff references, not current retry authorization.

Latest next-run diagnostic is a reviewed-before-use **callback-only classifier**, not TraceSource logging. SDK13.7 static IL ties useful TraceSource construction to a nonempty raw LogFilePath, so both remain disabled. New output is `transport|sequence|stage|channel|fixed-category|fixed-code`, maximum16 events,2048-character message scan. Raw messages/unknown strings are discarded. A category is a recognized textual indicator, not final cause; no-detail/unclassified remains possible. Offline208 tests/metadata/SDK-free classifier checks passed; hold retry until independent review and separate user authorization. No raw log request, TLS bypass or certificate/firewall setting change.

User now confirms Test RTrader/Pro login and personal agreements; inspected supplied screenshot shows Test-Orangeburg, No Market Data and green Order/RMS indicators. Do not repeat the login prerequisite question. Retry remains held for the standalone app. Next public diagnostic is **File > User Profile > orders Max Session Count**, read only; do not log out/restart/change accounts. A session-limit cause is unproven. Any future sanitized in-memory .NET TraceSource diagnostic requires offline implementation/review first; no raw SDK logging, certificate bypass or blind retry.

Second user attempt at October6 21:27 UTC specifically reported login-wait / ConnectionBroken / TradingSystem / RpCode0, then local exit2 and returned cleanup. No TS LoginComplete. **Hold SDK retry and connected notification.** No proven configuration fix was found offline. Smallest next user check is the already-known/current RTrader/Pro result for exact **Rithmic Test / Orangeburg**, same Test identity and personally completed agreements on this machine; share only system/gateway and success/failure. Agent does not access credentials, logs, run network tests or alter TLS/firewall/DNS settings. A successful RTrader login is diagnostic evidence, not RAPI conformance acceptance. The1800-second window below is our operator bound, not a vendor-required observation duration.

Latest user attempt failed before TS LoginComplete (October6 15:59:49 UTC): connecting/disconnect/cleanup-returned, exit2, local pipes/child cleanup completed. SDK cleanup return is not provider-logout proof. **No retry or connected notification yet.** Reviewed-ready wording below is historical; new sanitized callback diagnostics await focused review before another user-operated handoff. Normal desk remains stopped. Future approved retry uses the same finite commands below and prints `diagnostic|sequence|stage|channel|alert|connection|RpCode` with fixed vocabulary; only sanitized status lines should be shared, never credentials or raw SDK logs/messages. Diagnosis does not establish bad credentials or benign startup disconnection. Finite1800 seconds may expire before vendor observation; no automatic extension/retry.

Focused independent review accepted both P1 fixes (parent-reported20 offline tests/diff passing). Ready for the user-operated commands below and hidden Test credential handoff after personal RTrader/Pro Test agreements. Await actual user login result; readiness is not login completion/conformance approval. Normal desk remains stopped. This supersedes the pending focused-rereview gate below; no agent provider/credential execution is authorized.

Handoff remains gated on focused rereview after P1 input/pipe corrections. Insecure getpass fallback is refused before launch. Every initial/control/STOP write has an independent owned-child deadline; fault cleanup bounds STOP/wait/kill and joins the reader, skipping buffered/fake close. Check both SDK cleanup and separate `Conformance local cleanup: child-exited-and-pipes-closed`; unverified local cleanup or forced exit is not success. No new provider execution occurred.

User's clarified request names Test. A separate TS-only idle session is now compiled/prepared; it preserves the desk's loopback data service and recorder. After independent review and explicit user login authorization, the user first signs outstanding agreements personally in RTrader/Pro **Rithmic Test**, then runs the following from repository root in a foreground terminal:

```powershell
py -B scripts/rithmic_conformance.py plan --seconds 1800
# USER ONLY, after review/authorization; this transmits Test credentials:
py -B scripts/rithmic_conformance.py start --seconds 1800
```

The start command discloses TS `login_agent_opc`, one orders-session slot, Test constructor network IO and finite lifetime; requires `TEST TS IDLE`, then hidden Test username/password. No order/account API calls, subscriptions, recording, hub changes or reconnect. Status is printed in that foreground terminal: `test-ts-login-complete` confirms SDK TS LoginComplete, periodic `test-ts-idle` indicates the local idle loop. Notify RAPI only after actual login and while still connected, through separately authorized follow-up. **Stop: Ctrl+C in the owning terminal**, then check `operator-stop`, `cleanup-returned`, local exit0. Lifetime expires after1800 seconds following login; selectable60..3600, no indefinite session. Missing cleanup/forced termination leaves provider logout unverified. Do not substitute recorder `start` or increase recorder caps. Actual Test login/agreements/conformance have not been executed/accepted by an agent.

Offline review only, from repository root:

```powershell
py -B scripts/rithmic_connection.py plan
py -B -m unittest discover -s tests -p 'test_*.py'
powershell -NoProfile -File scripts/rithmic_bridge/build.ps1
```

These commands disclose public configuration, test synthetic fixtures and compile SDK metadata/run SDK-free queue checks; they do not log into SDK. Actual identity is `kehi:TradeDesk.RithmicBridge` / `0.1.0`. Existing recorder `start` is not a Test conformance command or idle session. The separate Test handoff above supersedes the earlier routing blocker; live execution still requires review/user authorization and personal agreement completion. Keep stopped recording/browser state intact. [Preparation boundary](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-preparation) supersedes older awaiting-response wording, not existing operational safeguards.

# Offline operator and developer runbook

## Current documentation stop point - 2026-10-06

[STATUS current stop point](STATUS.md#current-stop-point) owns completed reviewed checkpoints aca9314e38b258a782677299ecfe58f7dedb3ecd and e29764b0834c811a4cdc6a7662d1ce21d6100ce5, bounded acceptance, limitations and next action. Normal operation remains offline/recorded. Actual Rithmic is stopped at719145 awaiting [conformance response](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-correspondence); SDK delivery and technical acceptance are complete. The October 6 14:42 UTC approval covers documentation reconciliation only, without a new commit, push, provider restart or Slice 3/default-route promotion.

> Historical/superseded: the chronological records below preserve original approvals, evidence and pending-review/checkpoint/SDK-wait wording. The linked current stop point supersedes those pending actions. Historical provider acceptance grants no renewed credential/provider authorization; operational commands remain references requiring separate action-time authorization.

<a id="current-operations"></a>
## Workspace Slice 2 - 2026-10-06

Use `/workspace.html` on the existing loopback hub. Add tool panel selects a compatible runtime-installed catalog entry; Refresh tool catalog discovers installed/updated entries without rebuilding the host. Each instance has independent settings, Refresh, Close panel and Return to main. Tools use the designated primary chart regardless of focused comparison. Open diagnostics opens/focuses one read-only saved pipeline/owned-recorder diagnostic panel. Target, Tab with primary, Split panel, Pop out panel and Return windows apply to tools/diagnostics as well as charts/watchlist. Main departure closes owned child windows; external panels restore docked until explicitly reopened. Tool cleanup aborts and disposes subscriptions on close/remount; missing/incompatible tools retain settings and offer Refresh after local repair.

Multi-popout correction: clicking a panel tab or iframe content now synchronizes Panel target for toolbar actions; explicit dropdown selection remains supported. Pop out panel on an already-external panel focuses its existing window, and duplicate pending clicks do not open another. Distinct chart/tool/diagnostics panels may be popped simultaneously; each Return to main/native child close affects its own panel. This is UI selection only: primary tool/data context stays designated. Focused offline regression is `node scripts/browser_workspace_popouts.mjs` (owned loopback 8764/CDP9464, isolated profile and synthetic namespace); it actually closes its own main browser target with three children and verifies docked reopening/named restore. No real provider is started. Rithmic conformance is pending; keep the actual recorder stopped. [Bug/cause/final evidence/review gate](STATUS.md#workspace-slice2).

Current storage key remains `tradedesk.workspace.slice1.v1` and owner lock remains `tradedesk-workspace-slice1-owner` to arbitrate existing pages; payload version 2 migrates supported version 1 identities/settings in memory. Named snapshots use `tradedesk.workspace.named.v1`: enter a 1–48 character name and Save named (replace same name). Saving the same exact name replaces that snapshot; ordinary edits/current autosaves do not change named snapshots. Load named validates the snapshot and chart sources before switching; failed load/write retains the current view and saved bytes. Selection reloads the owner, closes children and restores externals docked. Maximum 32 named snapshots; capacity/quota failures do not remove data. Unsupported/corrupt library bytes are retained and saves/loads fail visibly. No automatic repair/delete/export or cross-port storage migration. Save workspace explicitly replaces invalid current bytes only after recovery; Default arrangement retains panel models/settings.

Import existing desk explicitly replaces only this isolated current workspace and copies current charts/watch/link/drawings/tools; legacy current/named runtime files remain untouched. Legacy named layouts are not bulk migrated. Review current approval/evidence in [STATUS](STATUS.md#workspace-slice2). Browser acceptance: `node scripts/browser_workspace_slice2.mjs` uses a new Edge profile, test-only loopback hub 8763/CDP 9463 and synthetic recorder namespace; it never starts the SDK or uses user Chrome storage. Evidence under ignored `output/playwright/slice2-*`; do not add profiles/screenshots/bundles/runtime recordings to Git. Baseline browser Rithmic regression is synthetic too. Rithmic Start/Stop controls are existing user-operated boundaries, not an instruction to restart.

## Current operational pointer - 2026-10-05 Central

<a id="rithmic-owned-connection"></a>
### Owned Rithmic shared-host connection - bounded live/Stop/reopen accepted

Current disposition - 2026-10-06 02:50 UTC: actual live quotes/forming bars/bounded history/MBO status and user-operated Stop/recorded reopening accepted; checkpoint719145stable,childExit0,SDK cleanup-returned,108recorded bars per contract,zero recorder errors,SQLite read-only reopen/quick_check ok. No recording owner remains in SQLite. Earlier pending-retry/review/Stop wording below is dated history, not an instruction to restart. [Final evidence and limits](STATUS.md#rithmic-integration-package). Two historical gaps,full-session/finality/lossless-depth/rights/fees/provider-confirmed logout remain unverified. Await separately scoped next work; no automatic Slice2/launch.

Status interpretation: top-level cleanup-returned means SDK cleanup calls returned. Nested capture.diagnostic.cleanup describes supervisor-local child/pipe resources; historical unverified was a missing success transition now fixed for future runs as child-exited-and-pipes-closed. Local child cleanup can succeed while SDK cleanup is incomplete; neither means confirmed provider logout. Historical disk evidence is not rewritten. Normal Stop remains workspace Stop Rithmic; browser close does not stop recording. Existing manual commands below are references for a user-decided future run, not a pending action.

Current 01:15 user retry stopped capacity with11336committed observations, successful bounded history and cleanup-returned, incomplete depth. Preserve recording; do not retry until bounded burst fix is independently reviewed. New origin reasons distinguish callback-queue-capacity,ipc-frame-capacity and output-pipe-failure; recorder/container fork plus100ms bounded callback admission preserve existing limits. Rebuild with `powershell -NoProfile -File scripts/rithmic_bridge/build.ps1` after source change; this compiles SDK metadata and runs a separate SDK-free queue-policy test only, never the SDK bridge. [Exact limits/evidence](STATUS.md#rithmic-integration-package). No automatic retry or limit increase.

Cleanup correction at 2026-10-06 01:08 UTC awaits independent re-review. Use workspace Stop for graceful cleanup. Ctrl+C or local fault cleanup now force-terminates only the owned bridge handle with bounded wait, closes unbuffered pipes and attempts ownership release, without writing/flushing to a stalled pipe; SDK flush/logout remains unverified. Normal control writes have a ten-second independent owned-child deadline; fault cleanup five-second wait/two-second reader join and finite SQLite busy timeout avoid unbounded buffered IO or credential-holding cleanup threads. No automatic retry/new user execution has occurred during this correction.

Current failed user attempt at 2026-10-06 00:56 UTC supersedes result-pending wording below. Recording shows partial SDK observations/both bounded histories, then blocked with cleanup unverified. Local pipe-close masking/ownership-release fix awaits independent review; no automatic retry or agent SDK execution. Share the sanitized `Local diagnostic` terminal line and final summary on any later user-decided attempt; it contains allowlisted stage/category/child-launched/known-exit/cleanup fields, never raw exceptions or credentials. Read-only status can include `capture` diagnostics. Never delete advisory owner rows/lock files to recover: OS lifetime lock is authoritative; stale rows can be replaced only after legitimate owner acquisition. [Evidence and limits](STATUS.md#rithmic-integration-package).

Offline review accepted at 2026-10-06 00:46 UTC per parent: reviewer 01a10ea0 / turn 01a10eac accepted all findings (22 focused Python, 10 Node, TypeScript/diff passed; prior 15 synthetic browser checks applicable). At 00:48 user received the consolidated live handoff below; no execution/result reported yet. Pending review wording is superseded; await user-operated run evidence. The delivered Console A alternative is `cmd /c "set TRADEDESK_PORT=8757&&npm start"` on unused 8757, leaving existing8753 intact. Console B is `py -B scripts/rithmic_connection.py start` with RUN and hidden MD prompts. Select NQZ6/ESZ6 Follow live, report state/history/depth, then Stop Rithmic and wait for foreground return. Browser close does not stop capture.

Consolidated operator sequence after independent review (from this repository; choose unused 8757):

```powershell
# Console A: local hub only; leave existing 8753 untouched.
$env:TRADEDESK_PORT='8757'
node server/hub.mjs
# Open http://127.0.0.1:8757/workspace.html

# Console B: disclosure, then user-operated foreground credential handoff.
py -B scripts/rithmic_connection.py plan
py -B scripts/rithmic_connection.py start

# Console C: read-only current status, without SDK/credential access.
Invoke-RestMethod http://127.0.0.1:8757/api/rithmic/state | Select-Object state,reason,sequence,lastReceipt,stale,history,books,gaps,cleanup,capture
```

Select NQZ6/ESZ6 observations and Follow live in the workspace; inspect both contracts, history/depth status and checkpoint. Stop with the workspace **Stop Rithmic** button, wait for Console B to return and check stopped/cleanup status with the read-only command above. Ctrl+C in Console B is the fallback; inspect cleanup rather than assuming it completed. Recorded mode remains available after Stop. Stop Console A with Ctrl+C only when finished with that newly started hub. No command above has been used here to start an SDK session.

Logical job:rithmic-shared-host-recording. Owner:this repository's foreground scripts/rithmic_connection.py process,OS lifetime rithmic lock inherited from existing Store; SDK child managed only by that owner. Data:runtime/rithmic-live/events.sqlite (WAL/checkpoints),snapshot.json and current-owner stop.json; binaries runtime/rithmic-live/bin. No scheduled task/autostart/legacy takeover or deletion. Existing8753/legacy processes untouched; multiple browser windows do not start additional feeds. [Approved package/current checks](STATUS.md#rithmic-integration-package), [contracts/limits](docs/PROVIDER_ADAPTERS.md#rithmic-integration-contract).

Independent offline review accepted; consolidated user-operated handoff delivered, result pending. Offline compiler only: `powershell -File scripts/rithmic_bridge/build.ps1`; SDK-free disclosure: `py -B scripts/rithmic_connection.py plan`. No SDK construction follows plan. Start personally in foreground PowerShell: `py -B scripts/rithmic_connection.py start`; review endpoints/identity/NQZ6+ESZ6/history window, type RUN and enter both host MD credentials through hidden prompts. Nothing goes in browser/arguments/env/config/credential manager; no persistent storage approved. Retained memory strings/SDK logging limitations remain. Existing R | Trader Pro host must have Allow Plugins on; credentials match host MD. No host/account configuration or other-platform shutdown is performed automatically.

Use a fresh owned localhost hub to load new backend/bundles, leaving user's8753 intact:choose a free port (e.g.8757),set `$env:TRADEDESK_PORT='8757'`,then `node server/hub.mjs` in a separate console and open http://127.0.0.1:8757/workspace.html. Default offline start never starts capture. In chart Source select NQZ6/ESZ6 Rithmic observations; Follow live tracks committed data, Recorded freezes for replay; watchlist Add NQ/ES observations exposes selected live sources. Global status reports history counts/errors,depth state,checkpoint,last receipt/staleness and cleanup. Stop Rithmic posts current owner token; wait for foreground return and visible stopped/cleanup status. Ctrl+C in foreground owner is fallback; forced termination remains cleanup-unverified. Stale Stop requests cannot target a subsequent owner. Closing the workspace stops its UI subscription/children, not an independently running recording job; explicit Stop or foreground Ctrl+C owns capture shutdown.

Recorded observations remain selectable when stopped; SQLite retains ordered audit,while snapshot retains bounded display data. Never delete/rotate automatically on2million-event/store/disk cap; visible failure requires a separately scoped retention decision. At most2 transient restarts create fresh epochs/rebuilds and bounded ten-minute backfill; terminal failures do not fight another platform/session. No deeper/weekend/full-session history guarantee or historical MBO. No provider test/repeated standalone probe is part of ordinary offline regression. Review and live handoff,then return to held Slice2 only after actual connection acceptance.

### Isolated workspace Slice 1

[Scope/verified results](STATUS.md#workspace-slice1), [approval](DECISIONS.md#workspace-slice1-decision). Existing typecheck/test/build commands apply. Start a freshly loaded owned loopback hub on a free port, e.g. `cmd /c "set TRADEDESK_PORT=8756&&npm start"`, then `/workspace.html`. User's running 8753 hub was untouched and may retain old frame CSP; new route needs a fresh hub. `/` and proof remain separate; no provider/auth command needed.

Origin/port-local storage: `tradedesk.workspace.slice1.v1` and cleanup key. Import existing desk reads current legacy chart/watch/link/settings/drawings only and explicitly replaces this isolated workspace; save its arrangement first if desired. Existing tools/runtime named layouts are not migrated/modified. Active panel does not retarget designated-primary context. Panel target + Pop out panel opens; Return windows/panel Return to main docks. Main-close closes children; saved externals restore docked until explicit reopening. Invalid saved records are withheld/recovered, bytes retained until explicit Save/Import; missing source requires explicit Import. Default arrangement preserves settings/models. Three-chart Slice 1 bound is not product ceiling. Review before Slice 2/implementation commit.

Rithmic email supplies RApiPlus.NET 13.7.0.0 location; package/plugin compatibility/rights review pending, not downloaded/validated. Earlier SDK-email wait passages are historical; no download/provider/auth action here.

Later scope supplement: the [bounded offline proof/window rule](DECISIONS.md#dockview-proof-decision) separately authorizes its loopback build/server/browser evaluation. Earlier docs-only/no-server-next wording below belongs to the preceding documentation slice. Full integration/provider/credential/job/remote operations remain gated.

<a id="dockview-proof-operations"></a>
### Isolated Dockview proof operations

Acceptance supplement: [current STATUS](STATUS.md#dockview-proof-slice) and R07 distinguish completed bounded window/owner/schema/range checks from remaining manual acceptance. The checklist below remains useful for repeat regression; its simultaneous-window/main-close/schema/owner items are no longer all untested. Native child gestures, background/minimize, real permission policy, physical monitor/DPI and heap checks remain open.

Later user-reported supplement: pop-out/move, pan/wheel zoom/crosshair/resize/sharpness on the other monitor, return retaining zoom/position, reopen and child responsiveness with main minimized passed on the user's setup per STATUS/R07. The checklist below is a future regression reference, not a new request to repeat those hands-on checks now. Stress/heap, real permission-policy permutations, missing-monitor recovery and measured mixed-DPI behavior remain limits; full integration/commit require separate approval. Leave the user's currently running 8753 hub untouched during documentation work.

Only after the recorded proof approval: `node node_modules/typescript/bin/tsc --noEmit`, `node --test tests/*.test.mjs`, `node node_modules/vite/bin/vite.js build`. Start only an owned loopback hub on a free proof port, e.g. PowerShell `$env:TRADEDESK_PORT='8753'; node server/hub.mjs`; browse `http://127.0.0.1:8753/dockview-proof.html`. Current desk remains `/`. Stop only the hub started for this check. No provider/helper/credential command is needed. Node/npm shim on this host was broken; installed Program Files npm CLI was used for the already authorized exact free-core install with ignored runtime cache, not a global npm upgrade.

Proof storage is browser-local and origin/port specific: `tradedesk.dockview-proof.v1`, plus `tradedesk.dockview-proof.cleanup`. It does not modify runtime/layout.json or named desk layouts. Keep that browser/origin for restore checks. Web Locks allows one proof owner; close the other proof main and reload if refused. Save before testing main-close. Saved windows restore docked with explicit Pop out reopening; browser restrictions and physical coordinates may prevent reopening/placement. A failed/invalid required-panel layout retains the last valid save; Default arrangement recovers the visible panels. Browser-local export/portability is not implemented.

Manual acceptance still needed after working-browser recovery: open A and B separately, verify native pan/zoom/crosshair/focus and resize on both, return them and compare settings/controller/subscriber counts; hide/reactivate tabs and repeat cycles; test native popup blocking/retry, missing/old/corrupt layouts and second-owner refusal; save with two children then main refresh/close, confirm children close and saved restore exposes both charts docked with retained settings; minimize/background the main during replay, move across physical monitors/DPI and test unavailable-monitor recovery. Inspect cleanup diagnostics for zero timers/subscribers/frames after shutdown and keep heap/leak claims separate from bounded counts. [R07](docs/DASHBOARD_RESEARCH.md#r07) owns raw verified results/gaps; [STATUS](STATUS.md#dockview-proof-slice) owns verdict and next action. Full integration needs another approval.

[STATUS owns current state/action-time gates](STATUS.md#current-state); [provider boundary](STATUS.md#provider-boundary) replaces historical auth handoffs below. Current manual consumers use owned native com.tradedesk.local.schwab/oauth_token; no keyring installation/old namespace/bootstrap repetition is prescribed. Accepted user bootstrap/quote/renewal are observations, not usable-token promises. Do not execute historical commands as follow-up to this slice. No provider/credential/server/task/commit/push/deletion action approved here; GitHub deferred.

Offline startup/export remains owned and credential-independent; bind only to 127.0.0.1. RUNBOOK owns logical-job registry/manual operations, with historical examples labelled at point of use. [Backup/review state](STATUS.md#preservation-boundary) accepts the personally verified additional-drive copy; retention/deletion separate. Rithmic waits for SDK/license/schema/rights/entitlement review, not gating completed bounded Schwab work.

[Design](docs/DASHBOARD_DESIGN.md) and [research](docs/DASHBOARD_RESEARCH.md) separate rules from raw ideas. Next action is independent read-only review, then user review, not the historical setup/resume checklist.


> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Original report below is dated evidence, not current token validity or renewed authorization.

## Current owned Schwab acceptance and stop point - 2026-10-04

User-operated owned bootstrap succeeded at 00:17 UTC; one SPY REST quote parsed at 00:30 UTC (HTTP 200, rowCount 1); explicit manual renewal succeeded at 00:31 UTC with expiresAt 2026-10-04T01:01:07.769632+00:00 and service com.tradedesk.local.schwab. Read-only local validation at 00:32:30.529694 UTC confirmed the saved renewed bundle, exact expiry, client-config binding, access/refresh token presence, verified HTTPS callback and omitted request scope. No values were exposed; socket construction and credential writes were denied. This implementation performed zero provider/refresh calls or credential writes. Evidence is user-quote-result.json, user-renewal-result.json and post-renewal-local-status.json under ignored output/schwab-auth.

Accepted scope: user-operated owned bootstrap, ONE pre-renewal parsed SPY REST quote, explicit user-operated renewal and independent local saved-bundle read/binding verification. No post-renewal quote check, freshness/streaming/market-open/full-session/candle-finality/history/options/new-grant full-capture acceptance. Expiry is an observation, not a future-validity promise. There is no unattended renewal, scheduler, feed, automatic retry or provider dependency in offline startup/export; capture/probe never renew automatically. Current consumers use only project-owned modules and the single native com.tradedesk.local.schwab/oauth_token bundle; no legacy dirs/config/helper/venv/keyring/credential fallback. No old credentials were copied or app permissions changed; the existing app can have Accounts and Trading rights, while this tool issues no account/order requests.

STOP tonight: user is done with terminal steps, and no additional quote, refresh or capture is requested. Later separately scoped work may verify one post-renewal quote and bounded QQQ/SPY history/options/capture, then actual market-open/session/extended-hours/recovery requirements; expiration may require newly authorized manual renewal. Rithmic remains gated on the requested SDK email and license/schema/rights/entitlements review, with Phidias preferred for evaluation. The SDK email does not gate completed Schwab work. Full archive ingestion/depth reconstruction, deferred preservation P3, retention/deletion decisions and unrelated authorizations remain pending; no deletion/push/schedule/provider startup. Separate-drive recovery is user-attested, not independently inspected here. This current summary supersedes earlier unconfigured/pending/expiry checkpoints below, which are historical.


## User-operated owned-grant SPY quote acceptance - 2026-10-04

At 00:30 UTC the user reported the documented one-request command returned {"status":"quote-parsed","symbol":"SPY","httpStatus":200,"rowCount":1}. This is user-operated acceptance of one parsed SPY REST quote using the newly bootstrapped owned bundle, not an independently repeated provider request. The documented command allows at most one GET /marketdata/v1/quotes?symbols=SPY&fields=quote, validates local binding/expiry, prints sanitized status and performs no refresh, credential write or market-data persistence. This implementation made no provider call. Source quote timestamp/prices/freshness were not included in the returned result; no streaming/market-open/finality/session/history/options/full-capture acceptance follows.

The main operator handed the user py -B scripts/schwab_auth.py renew --approved, with disclosure of token exchange and saved bundle replacement. This quote checkpoint preceded the successful 00:31 UTC user renewal recorded above; no renewal was run by this implementation. The combined documentation is committed at the current stop point. Broader six-request owned capture, history/options/session acceptance, streaming, Rithmic and all unrelated permission/schedule/account/order/deletion/push gates remain unchanged.


## Owned bootstrap success and current verification boundary - 2026-10-04

User reported at 00:17 UTC that local owned bootstrap returned stored, expiresAt 2026-10-04T00:46:50.724023+00:00, service com.tradedesk.local.schwab. At 00:18:16.142511 UTC this implementation locally read only the owned native bundle and verified structure, exact client-config binding, access/refresh token presence, exact https://127.0.0.1:8182 redirect, empty requested-scope field and an access expiry with more than the 60-second safety margin. Expiry matched the user report. Output includes booleans/timestamps only, no secret/client/token/callback-state values. Network socket construction and credential writes were denied in that check; providerCalls=0, refreshCalls=0, credentialWrites=0, legacyReads=0. Evidence: output/schwab-auth/local-status.json. This proves local availability/read compatibility at that instant, not future validity or provider market-data/renewal acceptance.

Current consumers import project-owned OAuth/native storage and validate the single owned com.tradedesk.local.schwab/oauth_token bundle. No legacy path/helper/environment/config/keyring fallback exists in those consumers. User bootstrap success supersedes prior unconfigured statements below; those checkpoints remain historical. Saved Schwab capture and finite manual quote/history/options routes are owned, but no new-provider market-data call or refresh was performed in this verification. Earlier REST evidence used the prior namespace and does not certify this newly issued grant.

> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Smallest next user-operated provider check, after explicit authorization, is ONE SPY quote GET to https://api.schwabapi.com/marketdata/v1/quotes?symbols=SPY&fields=quote, using the owned access token. From this repository in PowerShell:

```powershell
@'
import json, sys
from datetime import datetime, timezone, timedelta
from engine.schwab_oauth import read_owned_token, windows_store
from engine.schwab_rest import MarketDataRest, SafeFailure, failure_category
try:
    token = read_owned_token(windows_store())
    if datetime.fromisoformat(token['expires_at']) <= datetime.now(timezone.utc) + timedelta(seconds=60):
        raise SafeFailure('auth')
    result = MarketDataRest(token['access_token'], max_requests=1).request('quote', 'SPY')
    print(json.dumps({'status':'quote-parsed','symbol':'SPY','httpStatus':result['httpStatus'],'rowCount':len(result['rows'])}))
except Exception as error:
    print(json.dumps({'status':'blocked','failureCategory':failure_category(error)}))
    sys.exit(2)
'@ | py -B -
```

> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

This command reads only the owned bundle, enforces binding/expiry and a one-request adapter budget, and prints only parsed status/symbol/HTTP status/row count or sanitized failure category. Zero provider requests if local checks fail; otherwise one GET maximum, no retries, redirect following, proxy inheritance, refresh, credential writes, market-data persistence, subscriptions or account/order calls. It has NOT been executed here; syntax checked only. Expiry is time-sensitive: after 00:45:50.724023 UTC this grant fails the 60-second margin; a later check may need separately approved manual renewal, whose actual acceptance remains outstanding. No automatic renewal.

> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

After a successful quote check, the existing py -B scripts/schwab_probe.py is a broader maximum-six-call check: QQQ/SPY each GET /marketdata/v1/quotes, /marketdata/v1/pricehistory and /marketdata/v1/chains, with bounded two-day history/45-day options selection and sanitized local report persistence. py -B scripts/capture_schwab.py uses the same maximum six endpoints and additionally commits owned normalized capture/latest state and chart exports under runtime/schwab. Both need separately authorized user invocation; neither refreshes credentials. Real owned-grant REST/capture and manual renewal acceptance remain pending. Sunday UTC/Saturday local REST data does not prove streaming, market-open freshness, full-session/extended-hours completeness or candle finality. No Rithmic/feed/schedule/permission change/deletion/push follows from bootstrap success.


## Local pre-browser failure diagnosis and safe preflight - 2026-10-03

Reported user bootstrap stopped after the callback prompt and before the authorization URL. That position is before provider requests/credential reads or writes, callback listener, browser launch or returned-code handling: this custom CLI does not launch/probe a local HTTPS server or launch a browser at all. The original generic exception catch destroyed the exact cause. Valid synthetic app credentials plus a blank callback entry reproduce successfully through the actual CLI and mocked exchange. Therefore the exact registered callback/default is not a reproduced cause; entered values are unknown and were not inspected. No provider rejection can be inferred. The remaining local possibilities at that point are callback input completion, client/config validation or authorization-plan/state generation. New diagnostics identify the exact allowlisted stage/category without printing exception/value/URL/state details.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Next minimal diagnostic after review is `py -B scripts/schwab_auth.py preflight` in the ordinary interactive Windows console. It asks for the same operation confirmation and hidden local client credentials, then Enter for the verified callback. It performs no credential backend access, lock/store operation, network, browser launch or persistence, and prints either preflight-passed or sanitized stage/category. Share only that category/stage, never values or the returned callback URL. A passing preflight is local compatibility only, not provider authentication; do not blindly retry a bootstrap until any failing field/stage is resolved. Real bootstrap/exchange/storage remain action-time handoff operations.

Read-only V2 reference comparison at d71f9bf7eefd9cbde8989f553bcc2e2893722a45 inspected only scripts/schwab_bootstrap.py, smoke_quote.py, config.py, broker/schwab_rest.py and shared/keychain.py. Source hashes/findings are output/schwab-auth/source-comparison.json. No legacy module/config-loader execution, .env/settings values, credentials or token contents were read. V2 code defaults scope to None and omits it; uses the same authorize/token endpoints, UTF-8 base64 client-id:client-secret header, code/redirect/refresh grant forms and refresh-token fallback. Its nonsecret config parser strips surrounding whitespace/matching quotes, whereas app-key values were not inspected here; there is no evidence to add a key suffix. V2 treats client secret as opaque/nonempty; the new ungrounded colon restriction on the secret was removed (control characters/empty secret remain refused). Client ID still rejects colon delimiter/whitespace. V2's stale source-code default HTTP /callback is not copied over the verified production HTTPS screenshot. V2 full-URL flow checks state; its bare-code bypass is not adopted. V2 smoke_quote can auto-refresh and has split keyring entries; new renewal stays explicit with a coherent single owned native bundle. No V2 runtime dependency is introduced.

The separate online researcher reports the current official general [Schwab OAuth guide](https://developer.schwab.com/user-guides/get-started/authenticate-with-oauth) confirms HTTPS callbacks and app-specific credentials; Trader-specific reference is login-gated. This executor's web extraction returned no readable page text, so it does not claim direct verification of Trader-specific scope requirements. The researcher also reports maintained schwab-py preserves the app key, omits a scope argument and carries state; its local HTTPS-server/browser setup differs from this manual custom CLI and is not evidence of a server problem here. RFC optional-scope semantics alone are not Schwab-specific setup proof. No new scope/key suffix/permission expansion is requested.


> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

## Current Schwab independence handoff - 2026-10-03

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

The later user instruction resumes Schwab-only work and supersedes the earlier SDK-email stop for Schwab. Owned bootstrap/manual renewal code is implemented and tested offline; real owned configuration/auth/provider acceptance is still blocked pending action-time approval and local secret entry. Rithmic remains awaiting its SDK email; no feeds, schedules, account/order APIs, deletion or push are authorized. User reports a verified separate-drive backup; its location/evidence were not supplied, so this is user attestation, not an independently inspected recovery copy or deletion clearance.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

After explicit approval, from this repository in PowerShell run `py -B scripts/schwab_auth.py bootstrap --approved`. This uses standard-library Python and native Windows Credential Manager, with no keyring package, legacy helper/environment/config or old namespace access. The sole generic credential target is `com.tradedesk.local.schwab/oauth_token` (service/entry). Its single JSON bundle includes client ID/secret, registered redirect, empty requested-scope field and any returned scope metadata, access/refresh tokens, observed expiry and exact client-config binding. Bootstrap/renewal each use one native credential replacement; there is no separate config write or cross-entry rollback window. Legacy and prior unconfigured two-entry formats are not read or migrated. Secrets and returned callback URL are entered through hidden local prompts, never chat/CLI arguments/files/logs. Redirected stdin/stdout is refused before hidden reads, and GetPassWarning becomes an error before echoed-input fallback; an ordinary interactive Windows console is required. Do not launch under terminal recording/transcription. No secret value has been entered/read/copied/written by this implementation task.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Minimum operator handoff: inspect the registered app in [Schwab Developer Portal](https://developer.schwab.com/products/trader-api--individual/details/documentation/Retail%20Trader%20API%20Production). The user-provided production screenshot is ReadyForUse and confirms callback exactly `https://127.0.0.1:8182` (no appended slash), with Accounts and Trading Production plus Market Data Production. OrderLimit 0 does not prove restricted permission. Keep these app products unchanged and type MARKET-DATA-CALLS-ONLY to confirm only this tool's call boundary, not an app-level permission reduction. No port/listener is opened by this workflow; the verified callback uses port 8182. Enter client credentials locally; press Enter at the callback prompt to retain the verified URL. There is no scope prompt and the authorization URL omits scope. No minimum scope or permission reduction is guessed. OAuth makes scope optional and permits a server default or invalid-scope refusal ([RFC 6749 sections 3.3/4.1.1](https://www.rfc-editor.org/rfc/rfc6749.html#section-3.3)); current Schwab-specific default-scope requirements were not independently retrievable from its public portal. If the provider refuses omission, stop for evidence-backed diagnosis instead of inventing a scope. Open the generated authorization URL manually, review any terms/permissions before consent and cancel unexpected account/order permissions. After redirect, a failed loopback page is expected without a listener; paste its complete address into the hidden local prompt. Scheme/host/port/path, single code and strong state must match before the sole token POST. If Schwab omits state or returns an unsupported callback shape, stop for bounded diagnosis, never bypass validation. Public portal content was not retrievable for independent scope verification. The verified screenshot supplies callback/products, but no OAuth scope string; no secret-bearing settings were opened. Registered redirect remains exactly unchanged in authorize/token requests. Callback validation accepts only the browser's equivalent empty/root-slash path; wrong path/port/host/state remains rejected. State is sent and required back per OAuth; provider-specific behavior still awaits approved execution.

Fresh user reauthorization is the supported route. An old refresh grant is bound to its issuing client and remains validity/rights dependent; no safe migration is asserted without inspecting that matching context. This command does not read/copy the old grant or namespace. Reuse of the same approved portal app can be decided by the operator without any legacy runtime dependency. A new app/changed product/permissions/terms requires explicit review before consent.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Later separately approved manual renewal: `py -B scripts/schwab_auth.py renew --approved`. It reads only that owned bundle, validates its binding and makes one bounded POST to `https://api.schwabapi.com/v1/oauth/token`; no retry, proxy inheritance, redirect following, scheduler or capture side effect. Rotated refresh tokens are retained; absent refresh replacements retain the owned prior token. Invalid response or explicit scope mismatch fails before credential writes. Provider refresh expiry is unknown; refusal requires user reauthorization, not guessed lifetime. Each Windows credential blob is capped at 2560 bytes; oversized results fail without writing rather than silently split/store elsewhere. Bootstrap and renewal validate the entire bundle before a single write; injected failed writes retain the prior coherent bundle in mocked tests, and retry replaces both config/token together. Capture, probe and renewal all reject absent/mismatched bindings before provider IO. No application rollback writes are required; actual native storage behavior/durability is still unverified. A successful exchange followed by a storage failure may already consume the authorization code or rotate the remote refresh grant: local coherence does not prove remote grant validity. Do not retry the consumed code; use a fresh user authorization if needed. Mocked retry checks test storage replacement only, not provider code reuse. Credential storage or provider failures are sanitized; OS write durability and actual provider authentication remain unverified until approved execution.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved post-bootstrap handoff, not an instruction to repeat completed setup or run an auth-check/capture in this documentation slice. Future six-call capture remains separately scoped.

After approved setup, separately approve the finite auth-check and six-call REST capture (`py -B scripts/schwab_probe.py --auth-check`, then `py -B scripts/capture_schwab.py`). Renewal never automatically calls either. Owned saved-data re-export remains `py -B scripts/capture_schwab.py --export-only`; it needs no credentials/provider. Saturday REST responses do not prove live streaming, market-open freshness, candle finality, full-session/extended-hours completeness or futures entitlement. Rollback: stop invoking auth/provider commands, revert code/rebuild while retaining owned data; do not delete credentials/archives or restore legacy resources automatically.



> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). These two named C: copies retain their historical verification facts. User personally verified an additional other-drive copy October 3 at 22:58 UTC; no creation/reverification task remains. Auth/setup clauses below are superseded by the current provider boundary.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. Bounded independent preservation review accepted 258363f; a separately approved other-device/offline backup and outstanding retention/auth decisions remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The owned native credential target is `com.tradedesk.local.schwab/oauth_token`. User bootstrap reported success at 2026-10-04 00:17 UTC, and read-only local validation confirmed its coherent bundle/binding at 00:18:16 UTC with expiry 00:46:50.724023 UTC. No old Credential Manager fallback or keyring dependency remains. The pure AuthPlan still refuses implicit execution; explicit owned bootstrap/renewal is separate. Saved Schwab export remains offline. One user-operated pre-renewal SPY quote and explicit renewal are accepted; post-renewal quote and broader history/options/capture remain pending; this status check made no provider/refresh call or credential write. Expiry was valid only as observed, not a future access guarantee.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

## Independent review acceptance and deferred verifier hardening

Independent review accepted 258363f18e4014bd3215b0ce427c5d02a4f6971e within the archive/offline scope. It relied on existing full 57 GB hash reports and independently checked all paths/sizes in both copies, manifest byte identity, actual Rithmic quick_check/219039 bars/four contracts, V3 CSV 126 rows/hash, three Git object IDs and five preservation/two auth tests. No conflicting duplicate metadata occurs in the current 6467-entry manifests. Existing live/auth/market-completeness/deletion limitations remain.

Deferred nonblocking P3 for the next separately scoped verifier work: engine/preservation.py:114 currently skips per-entry metadata validation for a previously seen object. A synthetic second entry declaring 999 bytes for a 9-byte shared object was accepted. Validate metadata for every entry and add an independent conflicting-duplicate regression test in future work. Do not implement this tonight. STOP awaiting the SDK email; this accepted archive does not authorize deletion or provider/auth work.

## Current owned archive verification and restore

Data preservation is complete within the stated scopes; it is not bulk chart ingestion. Manifest SHA-256 is `2761e94114c0d49eb6d9c8652e00786c5bb93a6e25b2bc7a52cdaa3f119f0218` in both locations. Files remain outside Git. Do not rerun preserve/backup blindly: archive creation refuses an existing manifest/destination; all originals remain intact.

```powershell
# Ordinary offline chart paths:
py -B scripts/import_history_sample.py --export-only
py -B scripts/capture_schwab.py --export-only
npm.cmd start
# Finite verification; full archive verification reads about 57 GB and can take minutes:
py -B scripts/preserve_archives.py verify
py -B scripts/verify_preservation.py --backup C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03
py -B scripts/verify_offline.py --browser
# Explicit restore from the independent directory; refuses overwriting a destination:
py -B scripts/preserve_archives.py restore --archive C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03 --key 'v2:data/forward_capture/rithmic_bars.sqlite3' --destination runtime/restored/rithmic-bars-from-backup.sqlite
```

The JSON manifest maps `repo:sourcePath` to a canonical SHA-256 object under objects/<prefix>/<hash>.sqlite or .blob; restore accepts slash or backslash logical keys. Source paths/commits are historical metadata, not filesystem fallbacks. Restoring bytes never launches a provider, imports source applications, installs tools or enables schedules. A fresh machine separately needs independently installed pinned build dependencies/Python and appropriate IANA timezone data for calendar features; no old environment is reused.

SQLite snapshots used mode=ro/query_only read transactions and the supported backup API with existing WAL visible. Main/WAL hashes before/after prove byte stability per extraction; SHM reader coordination is not a preservation/integrity claim. Every snapshot passed quick_check and table-count equality. Backup files were independently copied/hash-checked, all SQLite entries reopened/count-checked; redundant full cell checks were not rerun on byte-identical backup copies. Guarded actual restores cover 219039 Rithmic bars (four exact contracts) and 126 V3 trades; trade/MBO/depth backup objects and three original Git commit objects reopen/validate without old paths or provider imports. Quick_check is not a claim of full exchange coverage, final flush, completeness or provider authenticity.

Machine evidence: output/preservation/archive-verification.json and restore-acceptance.json; existing chart evidence output/history-sample/acceptance.json. Legacy logical-job registry below remains historical/retired; this implementation performed no legacy controls or restarts.


From C:\Users\doubl\Projects\TradeDesk in PowerShell, with Node 22.12+:

```powershell
npm.cmd ci --offline --ignore-scripts --no-audit --no-fund
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd start
```

Open http://127.0.0.1:8740. This command starts only the offline hub; manual provider code is separate and auth is currently unconfigured. Stop this foreground command with Ctrl+C. Never stop processes by broad name. TRADEDESK_PORT can select an unused port. Runtime is fixed to this new repository's runtime/ so the hub, installer, fixture and recovery scripts share one location; it never points to V2/V3.

The default dataset is the recorded slice if installed; otherwise explicitly labelled synthetic. Select source/timeframe, play/pause, step, reset, seek and fit. Source time is historical UTC, not current market freshness. Gaps are counted and marked without invented candles. The OHLCV readout describes the latest displayed bar; SMA 10 uses the displayed timeframe's bars, including the current partial aggregation bucket. Only the latest selected source response can replace the chart. The primary source and instrument selectors support recorded NQ/ES/QQQ/SPY; changing source is not a futures contract roll.

## Consistent recorded fixture and recovery

Python 3.13 standard library is sufficient (no V2 modules imported):

```powershell
# Historical extraction is already preserved; do not re-extract from legacy paths.
py -B scripts/preserve_archives.py restore --key 'own:runtime/fixtures/recorded-nq.json' --destination runtime/recovery-check/recorded-nq-from-archive.json
npm.cmd run backup:fixture
```

The extractor uses URI mode=ro, query_only, one transaction and bounded SELECTs. It writes only runtime/fixtures/recorded-nq.json. It does not open source application modules or copy an active main database. Recovery copies this small consistent JSON snapshot into runtime/recovery-check and verifies SHA-256 and data validity. Do not repeat extraction merely to refresh a pinned acceptance fixture.

## Independently install a tool

After building the host once:

```powershell
npm.cmd run build:tool
npm.cmd run install:tool
```

In the running desk click Refresh catalog, choose Session summary, Add tool. Configure Lookback bars; settings and tool presence persist in runtime/layout.json. Reload restores them. Remove releases subscriptions. To update, change the independent tool source/manifest version, build that tool and install again, then Refresh catalog. Host dist/ is untouched. Installer retains the preceding installed version under runtime/tool-backups; npm.cmd run rollback:tool restores it. Refresh catalog after rollback. A missing/incompatible tool retains its saved settings in a visible placeholder. Tool API 1 is the current supported version; incompatible manifests are rejected before loading.

## Tool developer contract

Use tools/session-summary as the example. Export mount(context) returning destroy(). The context supplies current immutable-by-convention replay state, latest-state subscription, ordered-bar subscription, settings, element and AbortSignal. Dispose timers/listeners/subscriptions in destroy and honor AbortSignal. Build an ES module named bundle.js and a manifest with ID/version/API/settings. Runtime tools are trusted installed code with same-origin privileges, not sandboxed extensions. A new backend capability may still need an engine deployment; an existing-stream frontend tool needs no host rebuild.

## Scope and troubleshooting

Missing fixture is not live-data failure. Bad fixture contracts fail loudly. No missing bar is fabricated. Keep backups and original histories. Phase 3 includes offline ES/ETF charts and saved GEX; it has no provider ownership, full-session acceptance or AI. Later live trials must use the separately authorized ownership/cutover runbook, never this offline launcher.

Runtime and generated QA artifacts are ignored by Git. STATUS.md records executed checks and evidence; no result is inferred from build success alone.

## Repeat Windows browser acceptance

With an already installed Python Playwright environment and Microsoft Edge:

```powershell
py -B scripts/browser_acceptance.py
```

This reuses the installed test runner only; it imports no V2 application code and -B avoids bytecode writes. The script checks its port is free, starts/stops only its own node hub, blocks outbound page requests, builds only the independent tool, temporarily updates/restores that tool's source for the version demonstration, and records output/playwright/acceptance.json plus screenshots. It preserves the previous new-project layout in output/playwright/prior-layout.json, then leaves a reviewable recorded-chart/tool layout. It never launches live feeds or manages Windows tasks. A fresh host build must already exist. Simultaneous layout edits across multiple tabs are outside this release's acceptance.

## Phase 3 comparison desk

Below the primary chart, use the two comparison source/timeframe/cursor controls independently. Remove/Add chart owns and disposes each chart; at most three charts total. Link replay time deliberately applies the primary completed-minute cutoff, including after asynchronous source load. A cutoff before a comparison history begins clears bars/options; unlink restores its independent cursor. Failed source loads restore the selector to retained data.

Choose desk-nq / desk-es / desk-qqq / desk-spy for the overlapping September 18 17:00–18:59 UTC recorded slice. Replay availability and ordered-event sourceTime describe completed minute close; candle x coordinates retain bar start. Options select only snapshots received by that close. After 180 seconds they are stale and overlay lines are withheld. At cursor 8 the first recorded options are available; near the end of the two-hour slice these limited snapshots are stale.

GEX uses +call/−put gamma × OI × 100 × options spot², USD per 100% move. The flip is an ascending-strike cumulative zero cross, not repriced dealer gamma. Legacy maps contain the saved two-expiration / ten-strike selection, with native Greeks and unknown OI effective date. Expiry eligibility compares saved expiration date to snapshot America/New_York date; same-day is retained and no universal intraday cutoff is inferred. No live-grade calendar or predictive edge is claimed.

Projection uses the saved futures quote / ETF quote ratio, not futures last / options-computation spot. All 24 ratios independently match saved quote inputs; 15 differ from the options-spot denominator. Exact quote event timestamps are absent from these normalized snapshots: reproduction does not establish quote freshness or actual one-tick projection accuracy. Original chains remain unchanged; runtime/options/projection-inputs.json holds separately verified inputs/provenance.

Profile distributes bar volume uniformly through its OHLC range; it is not trade-at-price. Configure bucket size per comparison chart. Session high/low cover only loaded history; RTH open appears only when the actual 09:30 New York bar exists. CVD plots only a known recorded aggressor component; total delta is unknown whenever volume is unknown. ETF delta/CVD stays unknown and no side volume is fabricated.

Select Horizontal line and click the chart, or Trend and click two distinct times. Drawings persist by panel and dataset, follow chart pan/zoom/resize, and Clear drawings removes only the current dataset's annotations. Turn drawing off before normal navigation. Watchlist Move up/Hide/Reset persist; freshness is relative to the independent primary replay cursor, not today's market clock. Named layout controls save/restore the full workspace under runtime/layouts; names allow letters/numbers/spaces/hyphens. Single-operator use remains the acceptance scope.

Additional checks (existing local Windows Python/Edge, no downloads):

```powershell
py -B scripts/verify_phase3.py
py -B scripts/verify_projection.py
py -B scripts/browser_phase3.py
```

The projection verifier performs bounded read-only source queries and writes only local runtime/evidence. The Phase 3 browser script uses its own loopback port 8742, restores the prior current layout, and stops its own hub. Its named acceptance layout is retained in ignored runtime for review. Browser plugin was unavailable; the existing local Playwright environment is reused without importing V2 application code. Evidence is in output/phase3 and output/phase3-math.json / phase3-ratio.json. The baseline browser script can use TRADEDESK_PORT=8741 if 8740 is occupied; it stops only its own process.

## Phase 4 independent offline recorder and diagnostics

The Node hub remains offline at 127.0.0.1:8740. It reads reports only; UI/hub shutdown does not own the recorder. These finite synthetic commands never load credentials or contact a provider:

```powershell
npm.cmd run test:phase4
npm.cmd run recorder:demo
npm.cmd run recorder:inspect
py -B scripts/offline_recorder.py export
py -B scripts/offline_recorder.py reprocess
npm.cmd run audit:maps
py -B scripts/verify_offline.py --browser
```

The demo uses three synthetic trades, simulated disconnect/retry, bounded startup/backfill, ID overlap and a finite fake ticker capture. Repeating it is safe and does not refresh markets. Export creates a new uniquely named consistent SQLite backup; inspect/reprocess read this new app's store. Files remain under runtime/phase4. No source dataset is deleted or copied. Production-shaped demo limits are deliberately small: 1000 events, 32 pending entries, 8192 bytes per normalized event; they are synthetic test-store caps, not live retention approval. Default Store caps are 10000/256/8192. Cap/disk/queue failures stop progress and stay visible; no oldest-data deletion occurs.

Open Offline pipeline diagnostics and Refresh diagnostics to see the last saved recorder report, its report age, checkpoint, gaps/failures and current-map audit limitations. Saved-report is not a running-feed or fresh-market verdict. Missing/unreadable reports remain explicit. Event source time, receipt time, availability and ordered sequence are different. Pending queue entries are not durable until commit; interrupted writes retry atomically. Unverified changed-ID records are audit conflicts, never additional trade volume. Missing IDs retain legitimate identical trades and uncertain overlap.

New-app provider locks live under this repository runtime/phase4/ownership for all cooperating stores/trial directories. OS lifetime releases on crash; lock files may remain harmlessly. Do not delete lock files or SQLite owner rows to force ownership. A copied advisory row can be replaced only after acquiring the OS lock; active lock still blocks restored backups. This says nothing about legacy owners; no process/task metadata reads are required or permitted by this runbook. ForcedLogout/auth/entitlement are terminal; explicit offline rerun uses a new fake adapter, no provider reconnect fight.

The map audit reads bounded sanitized source SQLite rows using URI mode=ro/query_only and one transaction, without provider/application imports, copying/checkpointing a source database, or altering pinned replay fixtures. Research/legacy raw contracts are independently recomputed. Current full-map summaries/banked strikes lack retained raw contracts: definitions/ratios only, full raw gamma unavailable. Synthetic tests exercise full-map coverage rules separately. Exact expiry time, OI effective date, current freshness and precise projection quote times remain unknown.

Future live prerequisites are separate authorization, vetted real data-only transport and protocol contracts, verified data rights and legacy ownership handoff, authorized bounded runtime/retention and rollback/session acceptance. No later trial is scheduled or connected here.

Provider schema acceptance: `py -B scripts/provider_provenance.py --v2 <reference> --v3 <reference>` writes the source-hashed capability matrix. The aggregate verifier also runs `scripts/verify_sdk_adapters.py` with the independently installed async-rithmic==1.6.6 interpreter (async-rithmic 1.6.6), mocked sends and blocked sockets/DNS/HTTP/environment lookup. No source application or credential configuration is imported. The optional pin is feeds/rithmic/requirements.txt; no dependency installation was needed. See docs/PROVIDER_ADAPTERS.md for named Schwab profiles and remaining verification.

## Logical ownership registry (single registry)

Observed/verified 2026-10-03 16:33:20 UTC by the separate sole shutdown operator. All nine exact V2 tasks under `\TradeDesk\` have Enabled=false / State=Disabled; no attributable V2/V3 operational processes or listeners on 8765/8766/8730 remained. Two zero-owner observations, including 45 seconds beyond the documented 15/30-second keepalives, support quiescence within the verified ownership scope. No V3 task or active owner was found. This implementation performed no process/task controls.

**Later tasks under `\TradeDesk\`:** `desk-autostart` is disabled since the November 7 freeze, until Kevin resumes (start table above). `tradedesk-deploy-pr102-20261030` is disabled, cancelled by Kevin on October 29 before it ever ran, and kept for evidence: never re-enable it ([record](docs/handoff/2026-10-29-deploy-pr102.md)). Its Codex follow-up, the app automation `verify-tradedesk-pr102-deployment`, is paused and stays paused.

| Logical job / purpose | Verified owner / scheduler | Timezone | Inputs -> outputs / dependency | Disposition / successor / restore boundary |
|---|---|---|---|---|
| chart-stack / legacy desk application | TTD-V2, Windows `\TradeDesk\chart-stack` | exact original trigger in preserved XML; not independently interpreted here | chart/capture inputs -> old desk/history | retired, task disabled; new offline desk; authorized manual restore only |
| futures-capture / futures bars | TTD-V2, Windows `\TradeDesk\futures-capture` | preserved XML | futures transport -> retained bars | retired, task disabled; new live gate disabled |
| options-levels-capture / options maps | TTD-V2, Windows `\TradeDesk\options-levels-capture` | preserved XML | options/quotes -> retained maps | retired, task disabled; saved offline maps only |
| rithmic-capture / tick history | TTD-V2, Windows `\TradeDesk\rithmic-capture` | preserved XML | Rithmic data -> retained history | retired, task disabled; new live gate disabled |
| front-month-resolve / rollover | TTD-V2, Windows `\TradeDesk\front-month-resolve` | preserved XML | contract configuration -> roll selection | retired, task disabled; automatic rollover unsupported |
| macro-capture / macro records | TTD-V2, Windows `\TradeDesk\macro-capture` | preserved XML | external facts -> macro records | retired, task disabled; local prep cited facts manually |
| morning-desk-check / health report | TTD-V2, Windows `\TradeDesk\morning-desk-check` | preserved XML | old app state -> health report | retired, task disabled; manual offline diagnostics |
| eod-session-review / EOD report | TTD-V2, Windows `\TradeDesk\eod-session-review` | preserved XML | prep JSON + session -> report | retired, task disabled; manual local review successor |
| edge-scout / research report | TTD-V2, Windows `\TradeDesk\edge-scout` | preserved XML | research history -> research report | retired, task disabled; no successor in this slice |
| V3 source/application | TTD-V3; no identified task/process/listener | no active trigger found | preserved source/history | retired operational use; read-only reference |
| Erroneous GoogleDoc producer | unidentified | unknown | unknown -> GoogleDoc | unresolved; no recreated job or publication |
| Offline prep / review | TradeDesk scripts/local_brief.py; manual, no scheduler | explicit UTC timestamps; NYSE America/New_York | normalized input -> versioned prep JSON/Markdown -> review | offline/manual; no automatic restore/live gate |

[Shutdown verification and preservation manifest](runtime/legacy-shutdown/20261003T1629Z/SHUTDOWN.md) and [manual restore boundary](runtime/legacy-shutdown/20261003T1629Z/RESTORE.txt). Original nine task XMLs and tasks-before.json preserve definitions/settings; no task was deleted. Repository/history/databases/WAL/reports remain in place. Metadata manifest is not a data backup or integrity check. Restore/re-enable/provider launch needs separate explicit authorization; never rerun the shutdown procedure or automatically restore tasks.

Three chart workers required forced termination after grace attempts; their final buffers/cleanup are unverified. Tick/options orderly disappearance also does not independently prove buffered-write completion. Do not claim lossless shutdown. Arbitrary renamed external launchers are outside the operator ownership proof.

Shutdown source-state records V2 HEAD d71f9bf7eefd9cbde8989f553bcc2e2893722a45 and V3 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4. Earlier fixture/formula provenance pins remain historical, not claims that current V2 HEAD stayed unchanged.

## Manual local prep and session review

Finite commands from this repository; no scheduler, provider or cloud publisher:

```powershell
py -B scripts/local_brief.py demo --instrument NQ --synthetic
py -B scripts/local_brief.py demo --instrument ES --synthetic
py -B scripts/local_brief.py prep --input runtime/briefs/demo-nq-input.json
py -B scripts/local_brief.py review --prep runtime/briefs/prep.json --input runtime/briefs/demo-nq-review-input.json
py -B scripts/local_brief.py demo --instrument QQQ
py -B scripts/local_brief.py demo --instrument SPY
```

Open runtime/briefs/prep-nq.html or prep-es.html and the matching review-nq.html/review-es.html for complete **synthetic** demonstrations. Manual prep/review writes prep.html/review.html; JSON and Markdown companions preserve the same packet. Same inputs reproduce identical packet IDs and output bytes. These fixed local names replace only prior generated briefs. Source fixtures/stores remain unchanged. Browser acceptance: scripts/browser_brief.py with the existing installed Edge/Playwright interpreter; screenshots/checks live in output/briefs.

Input schemaVersion=1 requires source, quality, instrument, actual contract, asof, targetSession and bars. Parsed session/expiry dates are normalized to YYYY-MM-DD before holiday/early-close lookup or identity comparison, so compact ISO dates cannot bypass calendars. Normalized bars require eventTime (minute start), receiptTime, contract, open/high/low/close and explicit completion evidence: kind=bar_close or finalized_bar, final=true (boolean), completedAt and nonempty completionSource. Completion must be at/after minute close and at/before receipt/asof. Forming, missing-finality or inconsistent records are excluded and counted; elapsed time cannot finalize their OHLC. Source/quality identify receipt inference separately from recorded times. Instrument NQ/ES requires explicit NQ/ES H/M/U/Z6 contract and sourced contractExpiry {contract,expiresAt,source,quality}; expiry must exceed target window and asof, otherwise explicit roll is required. No automatic roll or mixing contract histories. QQQ/SPY actual contract equals instrument. Review input independently requires source (nonempty string/object), quality (nonempty string), optional provenance object and bars; its own canonical inputHash is retained and displayed. Prep source/quality never labels review observations. Missing, malformed or integrity-invalid prep fails review with nonzero exit; unavailable market fields remain explicitly unavailable in review context. The exact hashed prep packet is retained unchanged as explicitly historical prep-asof context. Review revalidates retained quotes/maps against review asof under the same 180-second policy; stale data becomes unavailable in separate review-time fields/sections. HTML and Markdown display both review and historical-prep provenance/time roles.

Calendar **us-cash-reference-2026-v2** pins all ten 2026 closures and November 27 / December 24 13:00 ET closes, verified at https://www.nyse.com/trade/hours-calendars and https://www.nasdaqtrader.com/trader.aspx?id=Calendar (2026-10-03). QQQ/SPY use cash RTH 09:30-16:00 America/New_York, close exclusive. NQ/ES use exactly the same **US equity cash-reference RTH**, explicitly not full CME trading sessions or settlement windows. July 2, October 12 and November 11 are normal cash days. Python zoneinfo handles DST; unsupported years/products return unavailable. Full CME holiday/Globex calendar and clearing trade dates remain unsupported. Official https://www.cmegroup.com/trading-hours.html warns holiday hours may change/finalize approximately two weeks beforehand; cash closures cannot establish CME closures. Examples from independent parent research: NQ Good Friday April 3 trades until 08:15 CT despite cash closure; June 19 / July 3 until 12:00 CT with next-Monday clearing dates; November 27 / December 24 until 12:15 CT versus cash close 12:00 CT. Do not reintroduce the obsolete 16:15-16:30 ET halt (eliminated June 28, 2021, CME SER-8788).

Only complete observed minute coverage with receipt and minute close <= asof produces prior cash-reference H/L/close. Partial, missing, future-received and wrong-contract bars never manufacture full-session levels. Recorded QQQ/SPY demo retains the historical 120-minute fixture and explicitly withholds 390-minute-session levels. Complete synthetic NQ/ES examples independently verify full-window levels, EM and projection without claiming real prices or quotes.

Expected-move arithmetic adapts only pure percent / IV behavior from inspected V2 dashboard/premarket_prep.py expected_move (historical formula provenance 54bfd8178; current preserved V2 HEAD d71f9bf7). Input {model,eventTime,receiptTime,anchorTime,expiry,contract,underlying,anchor,source} is always **PRIOR-CLOSE anchored**, not silently recentered on current quotes or labelled morning forecast/settlement. Capture window is final 30 minutes of the prior cash-reference session, end exclusive, dynamically shortened on early close; target expiry must match target session. Paired ATM model additionally requires callMid/putMid/underlyingSpot, percent=(callMid+putMid)/underlyingSpot*100, coverage=paired-atm and quality=bid-ask-mid. Native ETF dollars project to futures index points through the captured quote ratio; only explicit QQQ/NQ and SPY/ES pairs are supported. IV fallback model iv-252-v1 explicitly uses VXN for NQ/QQQ or VIX for ES/SPY, ivPercent percent units and anchor*ivPercent/100/sqrt(252), with declared one-session/252-session proxy assumptions. No certainty or trading edge claim.

Futures EM requires prior quotePair {futures,etf}, each with exact contract, price, eventTime, receiptTime, source and quality. Anchor and native ETF spot must match their captured quotes. CurrentQuote has the same quote contract and is displayed separately. Projection requires explicit native ETF underlying and contract (QQQ for NQ, SPY for ES), model=quote-ratio-v1, mapIdentity, nativeUnits=ETF dollars, source/quality, eventTime/receiptTime, levels (named native price values), and its **current** quotePair. Ratio=futures quote/ETF quote; named native prices multiply by that ratio. Quotes/maps must be available by asof, <=180 seconds old at their declared reference, and pair/map source times within five seconds. These are explicit conservative offline policy bounds, not measured provider guarantees. GEX metadata if supplied must remain USD per 100% move; no GEX recomputation or map widening is performed. Input assertions are structurally/time/arithmetic checked, not independently authenticated by this program.

Macro facts require text, HTTPS sourceUrl, eventTime and receiptTime <=asof. Operator supplies verified factual records; absent records stay absent. No autonomous news summaries, fabricated calendar events or external AI calls.

Recorded archival cash-reference demonstration (no verified bar finality, recorded EM/projection or receipt-time claim):

```powershell
# Prior session artifacts are historical; restore owned archival bars for read-only inspection only:
py -B scripts/preserve_archives.py restore --key 'v2:data/forward_capture/rithmic_bars.sqlite3' --destination runtime/restored/rithmic-bars.sqlite
# Do not convert persisted forming/final observations into completed-session facts.
```

Reads one bounded SQLite mode=ro/query_only transaction, exact contract/minute window, LIMIT 391; independent SQL count/MAX/MIN verify archival observations. Stored Rithmic forming and final writes share this table with no finality flag, so no completion evidence is inferred from age/persistence. Writes only runtime/briefs/recorded-{contract}-2026-10-02.json with source HEAD/path/table/selection/extraction time and normalized hash. Receipt is inferred at minute close, not observed. It is a recorded archival-observation artifact, with completed-session levels unavailable; converting bars into a useful prep packet requires independently established per-bar completion evidence, sourced actual contract expiry and any desired options/quote inputs. Never infer missing market values from synthetic examples.

Shutdown follow-up: [READONLY-FOLLOWUP.md](runtime/legacy-shutdown/20261003T1629Z/READONLY-FOLLOWUP.md) identifies the forced futures-bar writer, chart relay and dashboard roles. Only the affected futures_bars.sqlite3 immutable main image quick_check passed; WAL was excluded, so WAL-inclusive integrity and final flush remain unverified. Original file hashes/metadata were unchanged. Task exports declare UTF-16 but contain UTF-8 bytes: future separately authorized restore must read as Unicode text or use a correctly encoded derived copy, preserving originals. Nothing automatically restores or restarts tasks.

Future schedules/provider/credential use/cloud publication/live ownership remain disabled and need separate authorization. Legacy source/data remain preserved. Parent independent review is next.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Entire expired-original-grant procedure/commands are historical; current owned bundle/bounded acceptance supersede that gate.

## Historical manual Schwab REST preparation (2026-10-03; current auth blocked)

Owner: new TradeDesk manual probe only, finite foreground execution, no scheduler/persistent feed. The existing legacy registry remains retired; no legacy launch/restore is needed. Current auth gate is expired existing access token. No refresh/storage occurs in this tool.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Following original-namespace auth-check/probe example is historical. Current consumers use native storage, not keyring; do not execute this block as a setup prerequisite.

With the independently installed interpreter with keyring (no source application imports):

```powershell
py -B scripts/schwab_probe.py --auth-check
# Only after the approved operator auth step and confirmation of usable existing grant:
py -B scripts/schwab_probe.py
```

Default probe is exactly QQQ/SPY x quote/history/options, maximum six requests, no retries, with source/receipt timestamps and metadata in unique ignored runtime/schwab evidence. It stops on any request/parser failure. No credentials/raw provider error bodies are printed or retained. It requests two days of unfiltered extended equity minute history; no cash-calendar gate. Results do not install feeds, publish market data, refresh auth, prove full_45d_80 coverage or certify streaming. No recorded raw-response evidence is retained in this slice. Real HTTP failures are sanitized and require independent bounded diagnosis; no automatic reconnect. Rollback is simply do not invoke this manual tool; offline desk is unchanged.

Action-time gate: operator approval and credential handoff required for refresh/persisting replacement token in existing Credential Manager; new OAuth grants, credential copying/new storage and scope expansion require separate approval. Never pass secrets in CLI arguments or chat. Full stock extended-hours through 19:00 Central and futures overnight acceptance remain outstanding.

Probe completion contract: exit 0 requires all six data responses parsed (or an unexpired metadata-only --auth-check); partial runs, auth gates and failures exit 2. Saved partial results remain explicitly incomplete. failureCategory is allowlisted and never raw error/body text. Quote ageSeconds is null for receipt-only timestamps or future quote/trade clock skew; provider timestamp age alone never proves current market freshness.

Manual Schwab probe ownership observation 2026-10-03 17:54-17:56 UTC: user renewed original auth manually, then TradeDesk finite foreground probe completed twice and exited, 12 bounded market-data requests total, no scheduler/subscription/persistent provider owner. Legacy registry remains unchanged; no task/process controls or restarts. Sanitized runtime/schwab/probe-20261003T175612959795Z.json records successful Saturday REST responses and unverified streaming/session/finality gates. Access expiresAt was 2026-10-03T18:23:12.137442+00:00; later manual calls must check existing token and stop on expiry, never refresh automatically. User mentioned Optimus Futures/possibly Ironbeam for later Rithmic identification; no Rithmic attempt yet.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Historical capture/start example is not a request to execute. Saved export is offline; new capture uses owned native credentials and needs separately scoped approval.

## Finite Schwab capture and disconnected charts (saved export usable; new capture blocked)

Owner: scripts/capture_schwab.py, foreground/manual only. It takes the same OS lifetime runtime/phase4/ownership/schwab.lock as cooperating new-app recorders, before auth/calls; lock releases at exit. Observed 2026-10-03 18:07:27-18:07:31 UTC finite capture completed/exited. There is no scheduler/service/subscription or persistent provider owner; legacy retired registry unchanged.

```powershell
# Bounded authorized capture: six data-only GETs, existing unexpired access token, no refresh:
py -B scripts/capture_schwab.py
# After disconnect/expired auth: local read-only reopening, no credential or provider IO:
py -B scripts/capture_schwab.py --export-only
npm.cmd start
```

Choose Recorded Schwab capture in Source (QQQ or SPY). Last cursor includes Friday 18:59 Central observation in the accepted capture. Source time is candle start; receipt/unknown completion and gap scope are visible. SQLite normalized snapshots and separate latest state live under runtime/schwab/captures.sqlite; exported charts under runtime/schwab/datasets, never pinned fixtures. Caps: 16 unique captures, 8 MiB normalized capture, no deletion or automatic retention; stop on capacity. No new credentials or refresh maintenance. Export-only can rederive artifacts; it never contacts a provider. Snapshot transaction is all six responses or rollback, while chart files are individually atomic; failed export can leave one valid artifact and requires local re-export. Raw provider error text is not exposed.

Revert code changes to remove discovery; retained SQLite/export data stays in place, no deletion/legacy restore. Do not change legacy tasks, start V2/V3 workers or promote REST completion to prep/session facts. Verify new adapter/store scope and market-open completion before any future persistent integration.

Capture review corrections: duplicate capture retries do not update latest/receipt lineage; new unique observations use nondecreasing receipt order (commit order on equal receipts). Read-only export and repeated existing-identity save validate canonical semantic hash/content plus normalized interval/symbol/metadata before proceeding. Corrupt captures fail before export; do not rewrite their IDs or force latest pointers. Required REST availability/receipt/finality metadata and dataset provenance withhold session truth; damaged source requests retain the prior chart. Actual original archive remains preserved; correction work made no provider/auth calls.

## Bounded history sample (2026-10-03)

See docs/HISTORY_SAMPLE.md for owned storage, exact bounds/counts, guarded independence acceptance, rollback and deletion blockers. Current offline start/export uses only this repository. `py -B scripts/import_history_sample.py --export-only`; `npm.cmd run build`; `npm.cmd start` (127.0.0.1:8740). `py -B scripts/verify_offline.py --browser` uses independent Python/Node/installed Edge; no old environments or source databases.

Legacy-path extraction examples above are historical explicit reference operations, not prerequisites. Optional source audits now require explicit --source/--source-data or --v2/--v3 arguments. New SDK checks require independently installed async-rithmic==1.6.6 and explicit --sdk; Python Playwright suites require an independent installation. Manual Schwab paths use the configured owned bundle with user-operated bootstrap/quote/renewal acceptance; no legacy secret/config migration or fallback exists, and future provider work still requires action-time approval. Action-time authorization remains required for renewal/migration/provider calls. Do not invoke auth-check/capture during offline independence verification.
