# The October 26 hub abort, measured on the recordings — END-LOSS evidence of a real crash (Wave 1, desk)

Docs only. The Wave 1 desk item from the [crash report](../../STATUS.md#oct10-resume) ("measure the recording gap and recovery at the 09:18 hub abort"), answered read-only from the recordings with the acceptance reader (`scripts/acceptance/lib/recording.mjs`, the independent side of every automated check), the launcher log and the restarted hub's log. Scripts and raw output on the desk PC: `runtime\claude-evidence\endurance-20261026-crash\endloss-measurement*.{mjs,json,txt}` (not in git). No hub was started; nothing in the store was written. Times CT.

## What happened, in order
| Time | Event | Source |
|---|---|---|
| 09:18:05–09:18:14 | **Last record written** per instrument (6EZ6 09:18:05.6 … MNQZ6 09:18:14.2). Every `14.ndjson.gz` of the day ends in an unterminated gzip stream ("unexpected end of file"): the hub was killed with data unflushed. | recordings |
| 09:18:09 | The hub's last 1 Hz figures reach the launcher (heap 326 MB, RSS 674 MB). | launcher.log |
| 09:18:14 | Windows "Out of Virtual Memory": `codex-computer-use.exe` at 99 GB commit (not TradeDesk). | System event log (crash report) |
| 09:18:29 | Hub exit 0xC0000409 (fast fail). **15–24 s after its last record**: the hub stopped recording, and reporting, 15 s or more before it died — a stall under system paging, data buffered in the gzip stream, or both; the recording cannot separate the two. | launcher.log |
| 09:18:35 | Supervisor restarts the hub (6 s). Startup recovery reads every open segment to its last complete line: 3 torn last records dropped (MESZ6, MNQZ6, NQZ6; the reader counts ESZ6's partial last line too). | launcher.log, hub log |
| 09:18:36.3 | The new bridge logs in and subscribes all 12 futures (`HTO subscribe from 17:00`), book images rp 0 and MBO rebuild end at 09:18:36.8–36.9 for all 12; first live prints 09:18:36.5 (MNQ) … 09:19:00 (6B, thin). | recordings |
| 09:18:36–09:20:19 | Each instrument's session trades since 17:00 re-requested as history and merged (ESZ6 921,863 history rows after the restart; MNQZ6 2,241,066): the prints of the outage are back-filled as history rows, with Rithmic's aggressor side. | recordings |
| ~09:19:10 | **The new bridge loses its connection** (last live print 09:19:09.8 on ESZ6 / MNQZ6, 09:19:07 on 6BZ6); the hub logs `rithmic reconnecting — connection lost — restarting (reason disconnected, exit code 10, restart in 5s)`. | hub log, recordings |
| 09:19:15.6 | A second bridge process subscribes all 12 again; images at 09:19:16.3; live prints from 09:19:15.8. MNQZ6's first history request (id 7) never got its end (`HTF timeout` at 09:23:36); the second (id 41) completed rp 0 at 09:20:19. | recordings |

## Per instrument
Receive gap = last record before the abort → the first record of the restart (the `HTO` at 09:18:36.3). Live trade gap = source time of the last live print → the first live print after the restart (on thin FX it includes time with no trades). Back-filled = history rows (contracts) whose source time lies inside the live trade gap.

| Instrument | Last record | First live print after | Receive gap | Live trade gap | Back-filled rows (contracts) | Torn last record (hub / reader) |
|---|---|---|---|---|---|---|
| ESZ6 | 09:18:13.0 | 09:18:36.9 | 23.3 s | 23.6 s | 2,693 (3,631) | – / 1 |
| MESZ6 | 09:18:13.1 | 09:18:36.9 | 23.2 s | 23.6 s | 959 (1,969) | 1 / 1 |
| NQZ6 | 09:18:14.1 | 09:18:36.9 | 22.2 s | 22.5 s | 927 (963) | 1 / 1 |
| MNQZ6 | 09:18:14.2 | 09:18:36.5 | 22.1 s | 22.3 s | 4,332 (4,638) | 1 / 1 |
| RTYZ6 | 09:18:11.9 | 09:18:36.5 | 24.4 s | 24.6 s | 326 (384) | – |
| M2KZ6 | 09:18:11.6 | 09:18:36.9 | 24.7 s | 25.1 s | 93 (95) | – |
| 6EZ6 | 09:18:05.6 | 09:18:37.4 | 30.7 s | 31.9 s | 60 (98) | – |
| 6JZ6 | 09:18:06.4 | 09:18:40.0 | 29.9 s | 33.8 s | 78 (118) | – |
| 6AZ6 | 09:18:08.2 | 09:18:41.4 | 28.1 s | 33.2 s | 65 (99) | – |
| 6SZ6 | 09:18:07.3 | 09:18:39.8 | 29.1 s | 32.6 s | 25 (27) | – |
| 6CZ6 | 09:18:08.5 | 09:18:37.7 | 27.8 s | 29.3 s | 2 (16) | – |
| 6BZ6 | 09:18:05.9 | 09:19:00.0 | 30.5 s | 54.1 s | 33 (76) | – |

Second outage, all 12: 09:19:07–09:19:10 → 09:19:15.8–16.8 (about 6.5 s), back-filled the same way by the second subscription's history request.

## What this says (END-LOSS: zero recorder write failures and zero heartbeat-lost bridge exits over a run)
- **Not acceptance.** The run was invalidated by the system memory exhaustion; nothing here is counted for END-LOSS or END-RUN. It is the measured behaviour of the desk through a real fatal abort.
- **Lost for good: live lines for 22–31 s plus about 6.5 s per instrument** (book levels, BBO, market-by-order, stats) — about 29–37 s of book history per instrument on 2026-10-26, in two pieces; plus the 3 (or 4) torn last records. A replay of that day crosses two short book gaps there.
- **Trades are not lost:** every print of both outages came back as history rows with Rithmic's aggressor side (the subscribe back-fill from the session start, as designed); the bars, profiles and session figures are complete. History rows carry no order ids, so order-level studies are blind for those seconds.
- **Recovery worked as specified:** restart in 6 s, every open segment read to its last complete line and cut there (no repair, nothing guessed), subscriptions, book images and MBO rebuild within 1.9 s of the new login, history merged behind the live tape.
- **Recorder write failures: 1 after the restart** (the endurance samples show `failures` 0 before 09:18 and 1 after, in 15 samples); the failed operation and file were in the hub's status `recorder.errors`, which that hub took with it at the 10:56 power cut — **cause unrecorded**. The launcher log and the hub log carry nothing about it.
- **Bridge exits:** the restarted hub's first bridge exited with code 10 ("connection lost") about 35 s after logging in. The likely cause (not proven: the orphaned bridge's own exit is unlogged because its parent was gone) is the crashed hub's bridge process, which keeps its R|Trader Pro plug-in session until it stops itself 20 s after the last hub heartbeat (09:18:29 + 20 s ≈ 09:18:49, then cleanup / logout) — its logout from the shared plug-in session would break the new bridge's connection. Not a heartbeat-lost exit of a running desk; a consequence of the abort.

## Follow-ups (not started; for the Wave 3 closeout list, Kevin's decision whether they are V1)
1. **Orphaned bridge after a hub crash:** the supervisor could end the old hub's bridge process (identified by its parent pid) before starting the new hub, or the bridge could exit at once when its parent process dies, so the new login does not get cut about 35 s later. One extra outage of about 6.5 s per crash today.
2. **Recorder flush before a fatal abort cannot be guaranteed** (the hub was unresponsive for 15 s before it died); the only defence is the environment guard PR #85 added to the harness and Kevin's decision to keep Codex computer-use closed during runs.
3. Keep `recorder.errors` in the launcher log (one line per failure) so a later power cut cannot take the cause with it.
