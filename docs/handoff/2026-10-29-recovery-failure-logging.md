# Recorder recovery failure logging — October 29, 2026

## Visible outcome and changes

Every counted recorder failure now sends a bounded, single-line, redacted record to the hub's stdout (`server.log`) and, when supervised, over IPC to the supervisor's persistent `launcher.log`. Records name time, operation, recording path, code and cause; no extra error-object fields are logged. The existing last-20 in-memory error list and failure count remain. A failed sink does not break recording or suppress the other sink attempt. These logs are best effort, not fsync or power-loss guarantees.

Startup recovery reports segment errors as **recording recovery skipped** and continues other segments. Directory enumeration failures other than ENOENT are counted as `recover-list` and reported with the path; a genuinely absent recording store stays normal. A segment path that is not a regular file is rejected before indexing: Windows may otherwise treat a directory's zero size as an empty recording. No recording bytes are repaired, replaced or rewritten.

Files: `server/desk/recorder.mjs`, new `recording-errors.mjs`, the supervisor's validated recorder-failure message handler, focused tests and this report. Existing log redaction is reused. No provider bridge, orphan-process handling, market calculation, recorder format, replay state or automatic recovery retry is changed. The October 27 crash report's other follow-ups remain open.

Independent review of a14f94d identified a raw-path assertion that would fail on Linux because the existing redactor classifies a long slash-separated POSIX path as token-like. The final formatter applies the existing redaction to path components individually, preserving ordinary day/source/instrument/segment names while still removing opaque components. The IPC check compares both persisted records and their identifying recording suffix, allowing redaction of a temporary ancestor. Literal POSIX and opaque-Windows-component regression cases pass; the same focused suite remains 8/8. A fresh review is required on the new head.

## Checks actually run

- `node --test tests/desk-recorder-failure-logging.test.mjs tests/desk-recorder-errors.test.mjs`: **8/8 PASS**, zero allowed failures, in the separate worktree with normal host temporary-file access. Restricted execution initially denied fixture index renames; the subsequent fault checks exposed the Windows non-file issue above, which was corrected before the passing run.
- New cases: all 25 counted failures reach both sinks while the memory ring retains 20; redaction/one-line/bounds/field whitelist; independent sink failures; actual non-file segment rejected and named while another instrument recovers and subsequent new-part recording reads back exactly; enumeration error versus normal absence; a real isolated child process reports an error through the default Recorder and real Supervisor, leaving the same record in server.log and launcher.log after exit; stale-child/malformed messages ignored.
- Existing retry, unreadable-versus-missing and byte-preservation checks pass. A directory masquerading as a segment now reports EISDIR consistently on Windows instead of looking empty.
- Selected existing startup recovery, multiwriter and recovery-engine-membership checks: **3/3 PASS** (tiny synthetic recordings).
- `node --test tests/desk-replay-engine-lock.test.mjs`: **2/2 PASS**. Persisted replay state/calculation fingerprints unchanged; no engine bump.
- Full CI runs on GitHub, not the recording PC. No browser, live acceptance, endurance, replay workload, provider or real-desk shutdown/restart test was run. Synthetic fixtures are not live/session acceptance.

## Limits, rollout and desk checklist

**High-risk runtime classification:** this touches recording/recovery and the supervisor. PR102 was reviewed and CI-green on final head db0a783, then merged as767141d after Kevin's wave decision; it is **not installed**. Kevin subsequently cancelled Codex's October30 automatic install and handed engineering to Claude Code. The task is disabled and follow-up paused; no live pull/build/restart occurred. The installed application remains **b6e9b16**. Acceptance remains154/220; no PROJECT row state changes. [Current state and handoff](2026-10-29-claude-code-takeover.md).

After an approved future install, inspect the logs for any actual recorder errors and their named skipped paths. Do not induce a crash or damage production recordings to test the logger. Offline checks demonstrate the error path; real startup/recovery acceptance remains separate. A failed segment is reported, not silently treated as recovered or automatically repaired. Default log retention still applies.
