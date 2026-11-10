# Capture-schedule test made deterministic (October 31, 2026)

**Problem.** `tests/desk-options-hub2.test.mjs`, "capture schedule: a futures-option board a view used is kept after the view closes…", failed twice in six local-gate runs (`files()` 2 !== 3). After each `captureTick()` it waited a fixed 20 ms of real time for the capture file; the capture save (`server/desk/gex.mjs` `captureFop`, mkdir + gzip + writeFile + rename) is fire-and-forget and can take longer than that when the suite runs in parallel.

**Change.**
- `ChainStore` now tracks its in-flight saves (`inflight` set) and exposes `flush()`: resolves when every save started so far has finished, written or failed. `save()` keeps the same signature and result; the work moved unchanged into `write()`. Capture behaviour is unchanged.
- The test awaits `d.gex.captures.flush()` after each tick instead of `setTimeout(r, 20)` (two places). The other `setTimeout(r, 10)` in the file (line ~219) waits for an in-progress fetch, not a file write, and is left alone.

**Checks.** The file alone ten times: 9 pass / 0 fail each. Local gate on the head commit: see the PR comment.

**Limits.** Only the capture-file wait is changed; no other timing in the suite was touched.
