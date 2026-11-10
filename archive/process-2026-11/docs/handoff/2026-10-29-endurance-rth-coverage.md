# Full RTH coverage for endurance — October 29, 2026

## Visible outcome and changes

An elapsed 6.5 hours no longer establishes full-session endurance. The real summary requires consecutive measured intervals covering **08:30–15:00 America/Chicago on the run's weekday**. Incomplete, aborted, malformed or errored runs are not acceptance, cannot emit PASS verdicts, and the summary command exits 1. `END-RUN` explicitly reports session coverage and its reasons. Off-desk labels remain ineligible for desk acceptance.

The default early-start run continues through 15:00 even when its requested duration would end earlier; full-length runs whose sampler starts after the open or on a weekend stop instead of consuming hours on an ineligible session. Explicit short diagnostics stay short and are marked not acceptance. Budget calculations exclude whole pre-open/post-close intervals; boundary-crossing sample histograms stay whole because they cannot be truthfully split. This does not change numerical budgets. Time conversion reuses the existing independent harness helpers and the OS Chicago DST database.

Files: `scripts/acceptance/endurance.mjs`, new `lib/rth-coverage.mjs`, focused coverage tests, existing guard test expectations and RUNBOOK. Interval integrity requires finite increasing times, matching elapsed time, consecutive nonoverlapping intervals, and no pause exceeding two requested sample periods (normal scheduling drift allowed). The fixed regular-session gate does not certify holiday-calendar data or shorten the contract to a holiday session.

## Checks actually run

- `node --test tests/acceptance-endurance-coverage.test.mjs tests/acceptance-endurance-guards.test.mjs`: **19/19 PASS**, zero allowed failures, in the isolated worktree. The first restricted-context run passed 17/18 but the existing Windows memory probe could see only zero OS counters; the full focused run passed with host read access. This is not an allowlisted failure.
- Literal UTC expected boundaries for summer, October 30 and November 2 (DST change); early default end-time extension; short diagnostics unchanged; real summaries of 08:10–14:40 and 08:31–15:01 reject; missing, duplicate, reversed, malformed and sparse intervals reject; exact close edge, weekend, errors, abort and duplicate starts reject; off-desk label ineligible; quiet pre-open minutes excluded from budgets.
- Real CLI summary of a synthetic early-ending file: exit 1, saved `acceptance: false`, `complete: false`, Markdown NOT ACCEPTANCE. Fixtures do not establish recorded or live acceptance.

## Limits, desk checklist and rollout

No browser, live acceptance, endurance, replay or build was run. No process stop/start, live checkout edit, application install or provider action. The live desk stays on **b6e9b16**, recording. No PROJECT state/count changes (154/220). CI and independent review must pass on the final head before a merge; the full suite runs on GitHub, not the recording PC. After merge the corrected harness can run from a worktree with the live URL/store/log/output paths explicit. It need not be copied into or installed over the live desk.

Next real run: readiness GO, computer-use closed, sampler started before 08:30 CT, windows visible, one job at a time, measurements through 15:00. Inspect coverage and other budgets independently. This change schedules no run and certifies no previous report.

Independent review of 1fa5911 found two issues: RTH filtering removed the cumulative pre-open loss baseline, and a coarse requested cadence could widen the sparse-sample guard. Corrected by reusing the shared loss calculation with the original baseline and requiring acceptance cadence no coarser than 60 seconds. Regression cases exercise both through the real summary; 19/19 focused checks pass. A fresh review is required on the new head.
