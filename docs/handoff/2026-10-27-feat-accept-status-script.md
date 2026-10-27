# feat/accept-status-script — the acceptance bookkeeping script, committed (Wave 1, harness)

`scripts/acceptance/accept-status.mjs` and `tests/acceptance-status-script.test.mjs`. Read-only tooling: it changes nothing in the desk or the docs. The Wave 1 harness item "commit the acceptance-bookkeeping script": the October 24 script (`acc24/accept-status.mjs`, a session scratchpad file) applied the [acceptance rule](2026-10-24-acceptance-status.md) and the recount, and was never committed; the session that held it is gone. Rewritten from the rule as documented.

## What it does
```
node scripts/acceptance/accept-status.mjs [--root .] [--store runtime/acceptance] [--since YYYY-MM-DD] [--json] [--check]
```
- Parses **docs/ACCEPTANCE.md** (the Matrix and the Study inventory: 220 rows → kind, required check ids from the Automated column, the manual step), **PROJECT.md** (each row's state and whether its note says "**Accepted on the desk October …**"; feature rows by id, E records by id, additional capabilities by name, study rows as "<Group>: <Name>" by their PROJECT section — the two "Important Levels" rows are told apart that way) and **STATUS.md** (the "Accepted on the desk: N of 220" line with its per-kind figures).
- Scans the desk reports under `runtime/acceptance/<date>/<run>/report.json`: only reports with `label: "desk"` count (container runs never do); `checks[]` of a suite run and `verdicts[]` of a budgets run give check id → newest PASS (run folder, time) and newest result of any status; `--since` ignores older days.
- Judges every row: automated PASS (every required id has a desk PASS) / incomplete (the missing ids are named) / none; the manual step's class — none ("None beyond …", "None (… automated)", "Automated …; nothing manual", optional), kevin, schwab, live (live / market hours / RTH / Globex), look (`screens/looks-*`, "Look at", `LOOK-`), other — in that priority; the PROJECT state and note.
- Prints Markdown: the counts by kind against STATUS; **consistency problems** (STATUS ≠ PROJECT notes, a noted row whose PROJECT state is not BUILT, a row with no PROJECT line); **rows not noted whose automated checks all PASS, manual step none, state BUILT** (the candidates for a note at the next merge — a human still confirms the build and any look review before writing one); the pending rows grouped by what they need, with their missing check ids. `--check` exits 1 on a consistency problem (a docs-CI candidate); `--json` dumps the judgement.
- It does not write PROJECT notes: only Claude does that at a merge, from report evidence on the current build plus an independent look review (AGENTS). The reports carry no build id, so "on a current build" stays a human judgement (as in the October 24 rule).

## On the real documents and the desk reports (October 27, read only)
- 220 rows: 88 features, 28 E records, 16 additional capabilities, 88 studies. 75 desk reports read, 280 check ids seen.
- **154 of 220 noted accepted — STATUS agrees (49 / 17 / 5 / 83); every row has its PROJECT line; every noted row is BUILT.** The October 24 recount reproduced.
- Candidates not yet noted (checks all PASS, manual none, BUILT): F06.07, F15.03, F15.06, F16.04, F17.01, F17.02, F17.04 — for the merge-time bookkeeping of Wave 3 after the build / look confirmation (F06.07 and F15.06 are V1 stability rows whose live parts are judged on the endurance run; the script only says their matrix checks passed).
- Pending by need: live 13, Schwab 6, Kevin 7, look 1 (Watchlist and confluence: PLL-WATCHLIST), other 29 (incl. umbrella and PARTIAL rows), plus the 7 candidates = 66, the STATUS figure.

## Checks actually run
- `node --test tests/acceptance-status-script.test.mjs`: **5 / 5 pass** — synthetic ACCEPTANCE / PROJECT / STATUS texts and a temporary report store with hand-worked expectations (row kinds and keys, the state cell found in either column, the manual classes, newest PASS per id over desk reports only with a budgets verdict and an ignored container report, `--since`, the judgement and the Markdown, a STATUS mismatch flagged), plus the real documents (88 / 28 / 16 / 88, every row mapped, STATUS = PROJECT notes).
- The real run above. Full `npm test` on CI (the real-documents test runs there too, so a STATUS / PROJECT disagreement will fail CI from now on).

## Limits
- Reports carry no build id: the script cannot tell whether a PASS predates a row's code; the rule's "on a build at or after the row's code" stays a human judgement, as before.
- The manual-step classes are regexes over the matrix wording; a reworded step may land in "other" (never silently in "none": that class needs the matrix's own "None …" / "Automated …" phrasing).
