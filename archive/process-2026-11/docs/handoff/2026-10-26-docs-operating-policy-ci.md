# docs/operating-policy-ci — operating policy, V1 milestone, offline CI baseline

Docs and CI only. No desk, engine, study, harness-behavior or acceptance-count change (still 154 / 220).

## Visible outcome
- **One operating policy.** It lives in [AGENTS](../../AGENTS.md#operating-policy) (Kevin, approved October 25; Gate A correction October 26).
  - It explicitly supersedes the October 21 "without stopping for approvals", "Kevin is not asked" and live-folder build rules; those stay in git history.
  - CLAUDE.md points to it and imports `@AGENTS.md`, so every session loads it.
  - PROJECT's review / merge, wave and Boundaries wording point to it.
- **Merge gate (modified Gate A).** Claude may merge only when all of these hold:
  - CI concluded success on the exact head commit;
  - a **completed independent review of that exact head** exists (a review of an older commit does not count);
  - the focused checks for the change were run and reported;
  - no review finding is unresolved;
  - the merge is pinned to the head.

  High-risk runtime changes also get an independent review and one wave-level deployment decision from Kevin.
- **The V1 daily-use milestone** in [PROJECT](../../PROJECT.md#v1-milestone): rows listed by ID, with no row removed, narrowed or relabelled. **The V1 waves** are in [STATUS](../../STATUS.md#v1-waves).
- **An offline GitHub Actions CI baseline** (`.github/workflows/ci.yml`): GitHub-hosted runners, `contents: read`, no secrets, no provider access.

## Changes
- `AGENTS.md`, `CLAUDE.md`, `PROJECT.md`, `STATUS.md`: the policy, its pointers, the V1 milestone and waves, the batched "Needs Kevin" list, and the Sunday live results.
- `.github/workflows/ci.yml`, three jobs:
  - **docs:** relative links in changed Markdown files plus the four governing documents.
  - **build-test (Ubuntu):** `npm ci`, typecheck, build, `node --test tests/*.test.mjs` with a JUnit report, judged by `scripts/ci/check-test-results.mjs`.
    - It installs Python 3.12 and passes `TRADEDESK_INSTALLED_PYTHON`.
    - It creates the git-ignored `runtime/design-review` folder that A05 filesystem permissions writes into.
    - It skips only "A05 Python parent, child and grandchild …" by exact name: its probe calls `ctypes.WinDLL`.
  - **windows-a05 (windows-latest):** runs the whole A05 file and **requires** both A05 tests to run and pass.
- `scripts/ci/check-test-results.mjs`: a quote-aware JUnit parser (Node leaves `>` unescaped in test names). CI fails when:
  - the report is missing;
  - fewer than `minTests` (600) cases ran;
  - any failure is not in `tests/known-failures.json`;
  - a `--require`d test did not pass;
  - the runner's own totals (`<!-- fail N -->`, `<!-- cancelled N -->`) are missing, or count a failure that is not a named failing test case (a parent test failing after its subtests appears only there).

  Known failures that now pass are reported.
- `scripts/ci/check-doc-links.mjs`: relative-link check. Links into git-ignored local evidence (`runtime/`, `output/`) are counted, not checked.
- `tests/known-failures.json`: **the 9 known guarded-environment exceptions, by exact name:** S02 ×2, S03 ×2, H08 ×2, M06 ×1, M07 ×2. These tests need the S00 acceptance guard.

## Checks actually run
- **CI on `6a2478b`, all three jobs success:**
  - Linux: **1,526 cases, 1,517 pass, 9 allowed known failures, 0 unexpected, 0 skipped**. The Windows-only A05 probe is excluded by name.
  - Windows A05: 5 / 5 pass, both required A05 tests included.
  - docs: 345 relative links, 0 broken.
- **Earlier failures, each fixed at its cause** (never by adding to the known list):
  - `c53915a`: A05 needed a Python interpreter on Linux.
  - `8cd7011`:
    - the JUnit regex misread 768 of 1,527 cases;
    - a missing `runtime/design-review` folder;
    - the Windows-only `ctypes.WinDLL` probe.
- **Local:**
  - `git diff --check` clean.
  - Link checker: an injected broken link gives exit 1.
  - Result checker:
    - FAIL on a missing report;
    - FAIL under the minimum;
    - FAIL on a missing `--require`d test;
    - PASS on a valid report.

## Limits
- Branch protection is not available on this repository's plan, so Claude enforces the gate by checking the CI conclusion and the reviewed commit for the exact head SHA.
- Actions minutes are on the free tier. The Windows job uses Windows minutes (×2) for a single test file.
- The 9 known failures pass only under the S00 guarded acceptance environment; CI does not run that environment.

## Desk checklist
None: no desk behavior changed and no install is needed.
