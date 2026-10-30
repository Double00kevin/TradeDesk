# Computer Use memory prevention — October 29, 2026

## Outcome and changes

Kevin requested prevention of another oversized Codex helper without affecting recording or the October 30 deployment. The prior offending `codex-computer-use.exe` pid 30824 consumed 21,728 MiB working set and 98,895 MiB private memory when stopped at 19:58:43 CT. System memory usage fell from about 97% to 31%; TradeDesk hub pid 38928 continued running and recording. The helper's parent was ChatGPT.exe, with only conhost.exe as its child. TradeDesk's supervisor/hub/bridge were outside that tree. Runaway allocation is observed; the underlying vendor defect is not diagnosed.

Disabled exactly two installed local plugin settings in `C:\Users\doubl\.codex\config.toml`: `computer-use@openai-bundled` and `unified-computer-use@openai-bundled`, each `enabled=true` to `false`. This is the documented [local plugin disable setting](https://developers.openai.com/codex/config-reference). The [Computer Use documentation](https://learn.chatgpt.com/docs/computer-use) establishes the plugin/server setup. No undocumented memory cap, executable patch, registry hook, system-wide kill rule, scheduled watchdog or app update was introduced. No ChatGPT or TradeDesk restart was performed.

This removes the named native GUI skill and shared computer/browser automation component from newly loaded plugin configurations. Already-loaded chat tool inventories may retain tools; this chat will not invoke them. The vendor memory bug is not fixed, and no claim is made that plugin configuration is an OS process memory limit. The separate `codex-computer-use-swift.exe` remained small (61 MiB private, 3 MiB working set) and was not terminated.

## Verification actually run

- Parsed original and modified TOML independently with Python's `tomllib`; asserted the complete semantic delta was only the two named booleans, byte-length delta exactly two, concurrent source unchanged, and final readback exact. Atomic replacement preserved other configuration content. No credentials, account/provider actions or config contents were logged. Rollback metadata records prior booleans and file hashes, not a full configuration copy.
- The installed Codex CLI's `plugin list --marketplace openai-bundled --json` independently reported both version 26.1023.51421 plugins installed and **enabled=false**. No Computer Use invocation was used as a test, because it could re-create the offending helper. The live app's full restart/reload behavior remains untested.
- At **20:03:45 CT**, no `codex-computer-use.exe` was present; system physical memory usage was **33.8%**. Same TradeDesk hub pid **38928**, live main still **b6e9b16**, Rithmic and Schwab connected, recorder enabled/zero failures, recorded lines increased **24,363,046 to 24,383,492** during a three-second probe. No recorded/session acceptance claim or full-day continuity claim follows from this probe.
- Deployment action SHA256, reviewed installer SHA256, enabled state, next-run instant **October 30 16:05 CT** and desk-autostart enabled state compared unchanged before/after. Installer remains `C0612E46BA99D29E06B5E1B43B9FA85EC41183D2A8DDAAD46A06F5D5865E56EA`. The first comparison rejected text versus an automatically parsed JSON date; comparing actual UTC instants confirmed no schedule change.
- The existing `verify-tradedesk-pr102-deployment` current-chat follow-up remains available; no scheduling change was made. Both the Windows installer and follow-up use shell/files/desk endpoints rather than Computer Use.

Evidence: live ignored `runtime/claude-evidence/memory-20261029/` — helper-remediation.json, plugin-disable.json (targeted rollback and hashes), plugin-effective-list.json, deployment-before.json and prevention-final.json. Targeted edit procedure is in the isolated operator worktree's ignored `runtime/helper-memory/disable-computer-use.py`.

## Limits and desk checklist

No desk stop, pull, build, restart, acceptance/endurance run, provider login, recorder fault injection or change to the approved installer/task occurred. PROJECT and acceptance counts remain unchanged. Re-enable only by restoring the two named existing plugin `enabled` values to true after deciding the memory issue is resolved; leave unrelated settings intact. Do not relaunch Computer Use on the recording host as an experiment before deployment. Actual October 30 deployment, recording interruption and source postchecks remain pending in the deployment handoff.
