# GitHub Actions dropped from the merge gate; local test gate replaces it

Date: October 30, 2026 (evening CT). Branch `policy/drop-ci-gate`. Policy, workflow and test-tooling change only: no desk code change, no install, no desk restart.

## 1. What happened, in plain words

Every time code was pushed to GitHub, a file in the repository told GitHub to run TradeDesk's test suite on one of GitHub's own computers (this is what "CI" means: continuous integration, an automatic test run). The October 25 operating policy made a green result from that run one of the two conditions for merging a change, the other being an independent review.

On the evening of October 30 GitHub refused to start any more of those runs for this private repository. Its message named failed payments or the spending limit. The real cause is that the account's free monthly allowance of test minutes ran out: the Alpaca feed PR alone went through 13 push-and-review rounds that day, each a full run of about 19 minutes with a Windows job counted at double rate. GitHub's default for a used-up allowance is to refuse jobs, not to bill. Claude cannot see the billing page and changed nothing there.

Kevin was offered three ways out (wait for the monthly reset; trim the minutes per run; drop the GitHub step and rely on tests run on the desk PC plus the independent review) and chose the third: "my recommendation is option 3".

## 2. What changed

| File | Change |
|---|---|
| `AGENTS.md` (operating policy, merge gate) | The test evidence for a merge is now the **local test gate** run on the exact head commit, with its summary posted on the PR. The independent review of the exact head, the focused checks, resolved comments and the pinned merge are unchanged. The GitHub workflow is a manual tool only. The live-run rule now says the gate waits while a live acceptance or endurance run is active. |
| `CLAUDE.md` | The one-line gate summary updated to match. |
| `DECISIONS.md` | New entry `oct30-drop-ci-gate` recording Kevin's decision and what it changes. |
| `.github/workflows/ci.yml` | Runs only when started by hand (`workflow_dispatch`); no longer on pushes or pull requests, so it spends no Actions minutes on its own. The steps inside are unchanged. |
| `scripts/ci/local-gate.mjs` (new) | Runs what the workflow ran, from a branch worktree on Kevin's PC: relative-link check on changed Markdown, typecheck, build, `node --test` over every `tests/*.test.mjs` with a JUnit report, then the judge. Refuses to run from the live checkout, on a tree with uncommitted changes or untracked non-ignored files, and with any argument other than `--base` / `--test-timeout-ms` (every step always runs; no skip flag). Evidence goes to `runtime/gate/<stamp>-<sha7>/` (git-ignored). |
| `scripts/ci/check-test-results.mjs` | New `--also=<key>` option: tolerates a second named list from the known-failures file. The local gate passes `--also=deskPc`. |
| `tests/known-failures.json` | New `deskPc` list for tests that fail only on the desk PC while the live desk runs; filled only from an observed gate run, with the cause named. The 9 guarded-environment names are unchanged. |

## 3. How a merge works now

1. Build and test on a feature branch in its own worktree, as before.
2. When the branch is final, run the gate from that worktree, with the live desk left alone and no live acceptance or endurance run active:

   ```
   node scripts/ci/local-gate.mjs
   ```

3. Post the gate's summary lines (head SHA, "test cases N · failed K (known K, unexpected 0)", GATE PASS) as a comment on the PR. A run on any other commit does not count; every push needs a new run.
4. Independent fresh review of that same head; resolve every finding.
5. Merge pinned to the head: `gh pr merge --merge --match-head-commit <full sha>`.
6. High-risk changes still stop before the merge for Kevin's one wave-level deployment decision.

## 4. Checks actually run

- Gate run 1 (commit 865e74b, the first commit of the branch, to validate the script and learn what fails on this PC): doc links 0 broken; typecheck 0; build 0; 1,607 test cases in 303 s; failed 12 (known 9, unexpected 3); GATE FAIL. The three unexpected failures are explained and fixed in section 6.
- `tests/desk-hub-watchdog.test.mjs` alone: 7/7 in 8 s with `--test-force-exit`, 300 s timeout without it.
- `tests/desk-launcher-supervision.test.mjs` alone after the fix: 9/9 in 1.5 s; no leftover hub process (checked the process list for the test's temp-dir name).
- Gate run 2 (final head, after the fixes): posted on the PR as the gate summary.

## 5. Limits

- The gate runs on the desk PC, which is also the live desk's machine. It is a heavy job (the full suite is about 600 tests), so it waits for the end of any live acceptance or endurance run, and only one such job runs at a time.
- A test that fails only because the live desk is running (for example, a test that starts a second real hub) is listed in `deskPc` with its cause, so it does not block merges; it is still a real test on a clean machine, which the manual workflow can provide when wanted.
- There is no longer an automatic second opinion from a clean machine. The manual workflow exists for that and spends Actions minutes when used. On a manual run its docs job checks only the governing documents (it has no PR base commit).
- The A05 Python tests run on the desk PC with the interpreter `scripts/browser_s00.mjs` finds (the Codex runtime's Python unless `TRADEDESK_INSTALLED_PYTHON` is set); a missing interpreter is an unexpected failure, not a silent skip, so the gate does not need the workflow's `--require` flags.
- Independent review (October 30) noted a pre-existing edge in the judge's JUnit parser: two self-closing `<testcase/>` tags written on one line would be counted as one. Node's reporter writes one per line, and only passing cases are self-closing, so it can only lower the count toward the minimum, never hide a failure. Left as is.

## 6. What the first gate run found, and the fixes

The full suite ran in 5 minutes on the desk PC (it took about 19 minutes on GitHub's runner). Three failures were not on the known list; none was a desk defect, and none was caused by the live desk running on the same machine (a throwaway hub started under the supervisor the same way the test does came up and stayed up).

1. **`tests/desk-hub-watchdog.test.mjs` timed out as a file** although all 7 of its tests passed in about 8 s: on Windows its process stays alive afterwards (an open handle), and the per-test timeout then cancelled the file at 300 s. The Linux runner ended it on its own. Fix: the gate runs `node --test` with `--test-force-exit`, which ends each file once its tests are done. Run alone with the flag: 7/7 in 8 s.
2. **Supervision test 8 ("real hub: killed from outside…") failed at its first kill assertion.** The test expected the supervisor to report `signal SIGKILL`; on Windows `process.kill(pid, 'SIGKILL')` is TerminateProcess, Node reports exit code 1 and no signal, and the supervisor describes it as "ended from outside (Task Manager / taskkill /F)" — exactly the wording it already has for that case. Fix: the test accepts the Windows description on Windows. This was recorded earlier (October 27) as "a second hub cannot start while the desk runs"; that explanation was wrong — the hub starts fine, the kill is just reported differently.
3. **The same test then failed at the stop assertion.** After `SIGTERM` to the supervisor it expected "hub pid N stopped on request"; on Windows `Supervisor.signal` deliberately does not kill the hub (a kill would not be graceful) and finishes with the hub left running, unsupervised. Fix: on Windows the test asserts that behaviour (the SIGTERM line, no restart, the hub still answering) and then ends the hub itself in `finally`, so no throwaway hub is left on the PC. On Linux the test is unchanged.
4. The supervision file as a whole also timed out (300 s) after test 8's failure, for the same open-handle reason as item 1; `--test-force-exit` covers it.

`tests/known-failures.json`'s new `deskPc` list is empty: nothing fails only because the desk is running.

## 7. Desk checklist

None: nothing in this batch changes the desk, its data or its install.
