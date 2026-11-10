# Recovery and Windows sign-in startup — October 29, 2026

> Brought to `main` on November 2, 2026 from Codex's unmerged branch `codex/claude-code-takeover` at a889ee6 (PR #103 / #100, closed as carried over). Unchanged below this line: a record of October 29, when the desk ran b6e9b16 and the count was 220. Worktree paths it names are gone; current state is in [STATUS](../../STATUS.md#oct10-resume).

## Visible outcome

Kevin requested recovery of the stopped desk, then automatic startup after a Windows reboot, with provider login left to him. The installed application remains **b6e9b16e1fd1ed9241c159ec854f6eac070e028e**. Recovery at 17:43:51 CT restored the hub and Schwab; after Kevin logged into Rithmic, both sources connected and futures recording resumed. This change records local operating configuration, not an application implementation or an acceptance-count change.

The enabled task **`\TradeDesk\desk-autostart`** starts 30 seconds after **doubl signs in to Windows**. It does not run before Windows sign-in and does not configure automatic Windows sign-in. It runs under the user's interactive token with Limited privileges, with no saved Windows password. Provider login, R|Trader Pro startup and any account/credential setup remain Kevin's steps.

## Why the desk stopped

System event 1074 at 09:12:26 CT records a StartMenuExperienceHost-initiated Windows restart on behalf of doubl; event 6006 follows at 09:12:36, boot at 09:12:53 and event 6005 at 09:13:08. The latest pre-recovery Schwab recording-file write was 09:12:25. No hub, supervisor or port-8740 listener was present at recovery, and no enabled startup task existed. The old supervisor state still said running, with no later exit record. No matching Node/TradeDesk Application crash event was found from October 28 16:00 onward. The evidence supports the reboot stopping the desk and the missing startup configuration preventing its return; the exact process-exit time is unlogged. The October 28 Rithmic forced logout was an earlier, separate feed outage.

Pre-recovery logs/state and Windows events were preserved under `runtime/claude-evidence/recovery-20261029/`. Recovery used the existing launcher through detached `Win32_Process.Create` with provider prompts declined; no pull, rebuild, saved-credential change or provider login was performed by the agent. Five interrupted Schwab segments were read by recovery. This is not lossless or full-session acceptance.

## Startup configuration

- Task action: hidden Windows PowerShell, `-NoProfile -NonInteractive`, with an embedded encoded action. Human-readable action, exported XML, verification and reports are kept under `runtime/desk/autostart/`, outside Git. Action SHA-256: `03B20EE41A34B9D97116867563A8697A228A634987DB9251947FF87A873D4D76`; enabled task XML SHA-256: `8B1794D25C748CE6C0715DFF8DE9A5D8004A875DCD0FCA22DF699BC92963995B`.
- The action first checks the desk health endpoint. A healthy desk is left running; an existing supervisor still starting is given time to answer, rather than duplicated. A responsive different TradeDesk mode on port 8740 holds startup.
- Cold start uses the installed `TradeDesk.cmd` through hidden, detached `Win32_Process.Create`. The task's lifetime and five-minute limit cannot terminate the detached desk. Four explicit `n` answers decline provider-login/setup prompts; a missing or invalid answer file holds startup. Saved recorder/autoconnect settings and existing desk-managed sessions apply normally.
- Task settings: IgnoreNew; three retries one minute apart on failure; StartWhenAvailable; allowed on battery, without stopping on a power-source change; no idle or network condition. No R|Trader Pro startup or login task was added. All nine legacy tasks remain disabled. `desk-autostart` is a startup task, not an enabled `tradedesk-*` acceptance-window job.
- Logs: `runtime/desk/autostart/last-run.json` (outcome), `launcher.log` (cold-start output), plus the normal desk logs. The exported XML contains the actual action; changing the saved source file alone does not change the registered task.

## Checks actually run

- Windows PowerShell action syntax parsed with zero errors; installed action decoded and compared byte-for-byte with the saved source. Registered principal, trigger, delay, duplicate policy and input file checked.
- Manual scheduler run at **17:50:32 CT** returned **0**, outcome `already-running`, hub PID **38928 unchanged**. Recorder increased by **25,459 lines** during verification, zero failures; Rithmic and Schwab connected. No recording interruption or desk restart.
- Recovery's final live check at 17:46:27 CT: recorder 358,176 lines, zero failures, five recovered segments, no reported stalls or memory pressure. Read handles confirmed nonempty ESZ6 (446,040 bytes), NQZ6 (986,227) and ESH7 (42,121) gzip segments on disk; directory metadata had been stale.
- Legacy task states rechecked: all nine Disabled. No source, PROJECT row state or accepted count changed (154/220).

## Limits and desk checklist

An actual reboot/sign-in and the cold-start branch of this new task have **not** been exercised; the live desk was deliberately not restarted. At the next normal Windows sign-in, check `last-run.json`, the green source chips and growing recording counts/files. If provider login is needed, Kevin completes it; no data is invented or recorded from an unavailable source. A failed or expired provider login may require Connect in the desk after login. No acceptance run was scheduled or performed.

## Rollback

PowerShell, disable only the new startup task (does not stop the desk):

```powershell
Disable-ScheduledTask -TaskPath '\TradeDesk\' -TaskName 'desk-autostart'
```

This documentation is prepared in a separate worktree. The live checkout stays on main at b6e9b16. The operational task is already enabled; merging this documentation does not install or restart the desk.
