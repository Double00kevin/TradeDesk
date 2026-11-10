# fix/harness-fullday-stack: harness crashes and false FAILs on a full, busy recorded day

October 24, 2026 · Claude Code cloud session · branch from main 8cc1feb · **harness only: no desk, hub, hook or engine change (`REPLAY_ENGINE_VERSION` unchanged), no rebuild needed on the desk.**

The desk run being triaged: Kevin's PC, Oct 24 00:41 CT, main 8cc1feb, `node scripts/acceptance/run.mjs --suite charts,studies --day 2026-10-23 --at "2026-10-23 11:58:00"`. It replayed all 12 instruments over the full 2026-10-23 MBO day, the first charts run on a full day with an earlier session in the replay. Result: 172 PASS, 5 FAIL, 2 SKIP. All five FAILs were harness defects.

## Per FAIL

| Check | Root cause | Fix |
|---|---|---|
| CHARTS-rewardRiskCheck (crash, so **DRAW-RR** did not run) | `Math.max(...ticks)` / `Math.min(...ticks)` over every print after the entry bar (charts.mjs:408). V8 throws `RangeError: Maximum call stack size exceeded` past about 125,000 call arguments (Node 22 in the container: 120,000 ok, 150,000 throws). | `maxOf` / `minOf` loops (new `scripts/acceptance/lib/arrays.mjs`). |
| CHARTS-ownStudies (crash, so **STUDY-OWN** did not run) | `Math.max(...orRows.map(…))` over the 30-minute opening range's prints (charts.mjs:634). | Same. |
| CHARTS-twoSessionChecks (crash after CH-PREVCLOSE, so **STUDY-SESSIONLEVELS, PROF-NAKED, PROF-COMPOSITE2** did not run) | `sessionLevelsOf`: `Math.max(...prevRows.map(T))` and the same for the current session (expect-charts2.mjs:86–87). | Same. |
| STUDY-MBOINPUT | The replay's MBO book was `rebuilding` (a desk defect that another branch is fixing: replay MBO warm-up from the latest image). Without a book there are no iceberg increases, so the desk showed null and the harness compared it with values from the hub's earlier published signals. | Reports **SKIP** when `mboState` is not `ready`, with the reason, the same way STUDY-DD-ORDER does (charts2.mjs `mboInput`). |
| LOOK-FP-FORMAT (colours; the numbers part passed) | The probes sat on the row's middle line, which is where the Buy/Sell profile draws the row's volume number. That number is drawn in the theme's text colour, 12 px, whenever rows are ≥ 9 px and columns ≥ 34 px (`chart.ts drawFootprint`), and here a 4-tick row was 35.8 px high and its column 57 px wide. The two bad buy probes read `[37,170,249]` and `[60,175,244]`: exactly `#00a0ff` blended with 17 % and 28 % of the text colour `#d9d9d9` (R 217a, G 160 + 57a, B 255 − 38a), i.e. the anti-aliased digits. The sell probes, left of the number, were exact. It was not the POC outline (`#ffd200`), not an imbalance mark (the profile mode draws none) and not a thin row. On 2026-10-12 the buy segments' middles happened to fall clear of the digits. | Each probe is placed in the widest clear stretch of the row: clear of the number's line (± 0.75 × font), the POC outline on the row's edges, the bar's unfinished-auction marks at its high / low, and the last-price line. A row with less than 3 clear px is not probed (counted as `rowsWithoutClearHeight`). The rule did not change: both chosen colours must be exact (± 3) inside each side's span, in the same rows and on the same bars. Pure helper `clearSpan` (expect-charts2.mjs). The report adds `y` per probe, `rowPx` and `numbersDrawn`. |

## Every call spread over data-sized arrays in scripts/acceptance (replaced)

A TypeScript-AST scan found every spread argument of a call or `new`, and every `.apply`. The ones whose size grows with the data were replaced (line numbers as on the branch):

- `checks/charts.mjs:347` boxStyles bars (`minOf` / `maxOf`); `:409` rewardRiskCheck ticks; `:635` ownStudies opening-range prints; `:792` drawingAlert prints of the next 5 min.
- `lib/expect-charts2.mjs:87–88` `sessionLevelsOf` (PDH / PDL / SH / SL).
- `lib/expect-charts.mjs:200` `cot` (a bar's prints).
- `lib/expect-studies.mjs:397` `profileLevels` (price levels); `:434` `barPoc` (cells).
- `lib/recording.mjs:168, 176, 177` back-fill merge `add.push(...hist / rest / pick)` (`pushAll`).
- `checks/flow.mjs:398` oldest signal time; `:476` `compareRows` oldest placement.
- `lib/measure.mjs:93, 109, 147, 153, 154` endurance samples (`mergeHistList`, `maxOf`); `lib/budgets.mjs:41` new `mergeHistList` (the variadic `mergeHist` now delegates to it), `:60` `judgeStalls`.
- `checks/platform-final.mjs:39` `filesUnder` recursion (`out.push(...)`).

The remaining spreads are bounded by something other than the data: fixed lists, UI menu paths and labels, the bars on screen in charts2 LOOK-SERIES, the hours of a day, windows, tapes per instrument, error lists, tuples, and a 32 KiB chunk in `String.fromCharCode`. They are listed in `tests/acceptance-fullday.test.mjs`, and that test fails on any new spread outside the list.

Groups re-checked for the checks they hold: rewardRiskCheck → DRAW-RR; ownStudies → STUDY-OWN; twoSessionChecks → CH-PREVCLOSE, STUDY-SESSIONLEVELS, PROF-NAKED, PROF-COMPOSITE2. In the same groups, `firstTouch`, `paceAt`, `tdEffort`, `timeBars`, `volumeProfile`, `valueArea` and `nakedPoc` use plain loops, and the tests exercise them on 5 M prints.

## Checks run (container; harness checks, not acceptance)

- **Unit**, new file `tests/acceptance-fullday.test.mjs` (6 tests, about 20 s):
  - The old pattern throws on 5 M values. `maxOf` / `minOf` / `pushAll` handle 5 M values and keep Math.max / Math.min semantics: empty, NaN, values coerced to numbers.
  - `sessionLevelsOf`, `nakedPoc`, `volumeProfile` + `valueArea` and `timeBars` on two sessions of 5 M prints each, with planted extremes.
  - `firstTouch`, `paceAt` and `cot` on 5 M prints.
  - `profileLevels` on 1 M levels; one 5 M-row back-fill group merged by `tapeFrom`; `mergeHistList` on 200 k histograms; `judgeStalls` on 5 M stalls.
  - `clearSpan` on the desk's 2026-10-23 row geometry.
  - The spread guard. Checked: reintroducing `Math.max(...ticks)` at charts.mjs:409 makes it fail.
- **Fixture with two sessions**, dense enough to cross the argument limit: `make-fixture.mjs --instruments 2 --minutes 45 --rate 90 --prev-day 2026-10-09 --prev-from 18:00 --prev-minutes 50 --extra CME:ESH7`. That is 4.80 M lines. The primary's previous session holds 169,970 prints, its target session 178,099 at 09:04 CT. The hub came from this branch on an isolated runtime (port 8797, `TRADEDESK_DESK_AUTOCONNECT=0`), with headless Chromium 1194.
  - **origin/main harness**, `--charts rewardRiskCheck,ownStudies,twoSessionChecks`: `CHARTS-twoSessionChecks FAIL RangeError: Maximum call stack size exceeded at sessionLevelsOf`, the desk's crash reproduced. DRAW-RR and STUDY-OWN passed there, because their arrays (prints after the entry bar, 30 min) stayed under the limit on this fixture.
  - **This branch**, the same filter plus `mboInput,lookFpFormat`: **30 PASS, 0 FAIL**: DRAW-RR, STUDY-OWN, CH-PREVCLOSE, STUDY-SESSIONLEVELS, PROF-NAKED, PROF-COMPOSITE2, STUDY-MBOINPUT (`mboState ready`), LOOK-FP-FORMAT (numbers 17,928 → "17.9K"; colour probes clear of the drawn numbers, `numbersDrawn: true`).
  - **This branch**, `--suite charts,studies,flow` at 09:04 CT: **198 PASS, 2 FAIL, 2 SKIP**. Neither FAIL comes from this change:
    - STUDY-DD-ORDER: the target is 55 s before the fixture's data ends (14:05 UTC), so its play to bar start + 150 s cannot happen ("covered: false"). This is an artefact of the fixture.
    - FL-DOM-PROFILE-PLAY: the reset profile shows a few more contracts than expected on one row (929 vs 896). Its code path is unchanged, and the **origin/main harness FAILs the same way** at 09:00 CT on this fixture. It looks like a timing edge of the check at this fixture's print density. It is reported, not fixed here. It passed on the desk's real days.
  - SKIPs: ST-T3 (104 bars < 150) and FL-HEAT-PIXELS (no candidates). Both are fixture-related.
- **Gates**: `npx tsc --noEmit -p .` 0, `npm run -s build` 0, `npm test` **1417 tests, 1405 pass, 12 fail**: exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). Acceptance unit tests (9 earlier files) 87/87; `tests/acceptance-fullday.test.mjs` 6/6.

## Desk command (PowerShell, `C:\Users\doubl\Projects\TradeDesk`, after merge; no restart needed, harness only)

```powershell
node scripts\acceptance\run.mjs --suite charts,studies --day 2026-10-23 --at "2026-10-23 11:58:00"
```

What to expect:

- DRAW-RR, STUDY-OWN, STUDY-SESSIONLEVELS, PROF-NAKED and PROF-COMPOSITE2 now run.
- LOOK-FP-FORMAT colour probes avoid the drawn numbers.
- STUDY-MBOINPUT reports SKIP while the replay's MBO book is `rebuilding`, and runs again once the MBO warm-up fix is merged.
