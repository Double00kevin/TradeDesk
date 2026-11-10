# Monday fix batch, Phase A — what the screen says — November 2, 2026 (`monday-a-wording`)

**STATUS: IMPLEMENTED, focused checks below; NOT merged, NOT installed — the parent session merges and installs after the close.** Items 1, 2, 5, 8, 9, 10, 12 and 15 of the [Monday findings](2026-11-02-monday-findings.md) (the batch's findings file, written in the live checkout by the parent session and committed on this branch unchanged at its request; `main` with Phase C, PR #128, merged into the branch before the final gate). No calculation changed anywhere: every number on the desk is the same as before; only sentences, a hidden row of buttons, and which history a 15-second chart asks for.

## 1. What happened, in plain words

On Monday morning Kevin and Claude went through the desk after the weekend installs and found a handful of places where the screen said something wrong, said nothing, or used a code word. This batch fixes the wording items; Phase B (hub numbers) and Phase C (housekeeping) are built in parallel on other branches.

| # | What Kevin saw | What the screen says now |
|---|---|---|
| 5 | The gamma panel's "From last" column read +304 then +299 ticks for the same wall on one chain. | The column is "From live print"; its hover says: ticks from this market's live print (the last trade on the chart), not from the chain's underlying last, so the same level reads a different distance as prints arrive. The numbers are unchanged. |
| 9 | Choosing SPY on one chart switched the heatmap, the gamma panel, the DOM and the other chart too. | The dialog opened from a linked chart or DOM carries one line: "Selecting changes every linked panel (link group green): the other charts, the DOM, heatmap and gamma panels in that group switch to the same instrument." The linking itself is unchanged; the "+ Add instrument" and scanner dialogs, which link nothing, carry no line. |
| 15 | The ESZ6 15-second chart said "prev close: not loaded" while the 5-minute chart showed "vs prev close 7614.50 (10-30)". | The 15-second chart shows the same "vs prev close 7614.50 (10-30)". Cause: a chart whose bars are shorter than a minute never asked for history (a minute row cannot be split into 15-second bars), so it never saw the previous session. It now asks for 1-minute rows over the same window (one request per market switch or new session, like a minute chart; without the per-price profiles it would not use) and keeps only each minute's start and close for this readout line — none of them is drawn. The reference is the same last trade the minute charts show, split- and dividend-adjusted the same way (the chart's corporate actions) and rebuilt when those change. |

## 2. Changes

| File | Change |
|---|---|
| `src/desk/chart/chart.ts` | `featuresInUse` adds `volume` (volume pane) and `profile` (session / visible column); `featureStates` judges `gamma` with the host's gamma result, or "loading" while the host waits for the first answer (new host hook `gexPending`); `drawDisabledFeatures` wraps a line onto a second line (`wrapLines`); `regimeNow` shows the regime sentence while the regime reads "no data" (or no column has arrived); sub-minute charts request the 1-minute history as a reference (`requestReferenceHistory`, without profiles; `buildReference` adjusts the kept rows for splits / dividends like `buildHistory` and keeps start and close only in `refHistory`; reset with the store, the bar type, the history window and tick precision; rebuilt when the corporate actions or mode change) and `markerSpans` falls back to it for "vs prev close". The host hook `requestHistory` takes an optional `{ profile }`. |
| `src/desk/chart/series.ts` | `prevSessionCloseFrom(ref, bar, sessionOf)` and `wrapLines(text, max, maxLines)`. |
| `src/desk/panels/chart-panel.ts`, `src/desk/panels/market-panel.ts` | Pass their link group to the dialog; the chart panel tells the chart while its gamma watch has no answer yet, and sends the reference request without profiles. |
| `src/desk/panels/gamma-panel.ts` | The levels table's last header is "From live print" with the hover sentence (`FROM_LIVE_PRINT`, `FROM_LIVE_PRINT_TITLE`). |

Side effect worth knowing: the instrument details' feature table and the scanner's hover list every feature row, so they now also show "Volume" (same reason as "Volume profile" and "Time & sales").

Not changed: `server/desk/*` (Phase B / C files untouched), `src/desk/dom.ts`, the Connection & recording dialog, any calculation, the replay engine, the TD Regime rule.

## 3. Checks actually run (offline, in the worktree; the live desk untouched)

- `npx tsc --noEmit`: clean.
- `node --test tests/desk-monday-a-wording.test.mjs`: 12/12.
- The full local gate (`node scripts/ci/local-gate.mjs`) on the exact head: posted on the PR. (The first run, on 4dba909, had typecheck, build and the judge green — "known 9, unexpected 0" — and failed only the doc-link check, because this file linked the findings file that is not in git yet; the link is now plain text.)
- Independent review 5 (short, of the merge f6cb7c3 and c7fa74a): APPROVE — the diff against `main` is exactly the Phase A files, nothing of Phase C lost or altered, STATUS holds both bullets, the findings file is byte-identical to the live copy, every `pickInstrument` caller compiles, Phase C's tests pass on the merged head. One install note (below).
- Independent review 4 (a fresh reviewer, of d76eccb): APPROVE with one low should-fix (a replay recorded from Schwab with no book columns at all would have shown the Schwab-books sentence next to the plot's "no depth recorded"; now a replay keeps its regime label while it has no column) and nits (a service reason ending in a full stop produced "..", fixed; the reference rebuilt once more than needed after arrival, fixed; the rest recorded under Limits), all applied in the final commit.
- Independent review 3 (a fresh reviewer, of 278319c): APPROVE on condition of two should-fixes (a service "unavailable" answer was ignored when the trade source's own row allows gamma, so a Schwab stock whose chain failed showed nothing; the 15-second reference skipped the split adjustment the minute charts apply) and five nits (a Schwab replay shows the same regime restarts; a stale sentence in this file; the loading sentence; the "print" word on Schwab level 1 in the hover; two desk-only paths), all applied in the next commit; the review of that final head is posted on the PR.
- Independent review 1 (of 4dba909): one blocker (item 12's first sentence was false — see the table) and four should-fixes (the warning flashing while gamma loads, a self-contradicting disabled sentence, the reference history's size, item 9's second half), all applied or recorded here; a fresh review of the final head is posted on the PR.
- Read-only check of the live desk at 10:17 CT on November 2 (`GET /api/desk/snapshot?market=schwab|US:SPY` on the running hub, nothing changed): book state "ready", price provenance `level-1-last-price`, `priceOnly: true` — the facts behind items 10 and 12.
- **Not seen live.** The first live look is on the desk after the install — checklist in section 5.

## 4. Decisions made while building (for Kevin to confirm or change)

- **Item 12 is wording only.** The honest sentence names the real cause (the regime restarts on every snapshot image). Making the regime work on Schwab books is a rule change in `src/core/regime.mjs` (a Schwab image is not a feed restart) and is left for Phase B or a PROJECT row. A replay recorded from Schwab shows the same sentence (the recording holds the same one-second snapshots, so the regime restarts the same way); other replays keep their coverage label "no depth recorded"; a Schwab market whose level-2 permission is not known yet keeps the regime label (no claim).
- **Item 15** asks for 1-minute rows over the minute charts' window (3 history days by default; a 5-minute chart asks for 5-minute rows, so the request is not identical, but the previous session's last trade is), without per-price profiles. On a sub-minute chart nothing of that history is drawn: a 15-second bar cannot be made from a minute row without inventing prices. Cost: one more minute-history request per sub-minute chart on each market switch or new session (a linked instrument switch fires it on every linked sub-minute chart), and about 4,000 small records (start, close) per chart kept.
- **Item 9's sentence names the link group's colour** (green, red …), which is the dot on the panel's toolbar. "Default" at the top right is the workspace's name, not the link group. **Not done:** the findings file's second half of item 9 — "make a newly added chart say whether it joined the link" (a new chart or DOM silently joins the green group). The Phase A brief asked for the dialog line only; the new-panel note stays open for the parent session to assign.

## 5. Desk checklist (after the install, during market hours)

3. Open the dialog from a linked chart: the link-group line; from the watch list's "+ Add instrument": no line.
4. Gamma panel: last column "From live print", hover sentence; the tick distances unchanged.
6. The heatmap panel on Schwab SPY: "TD Regime: not available on Schwab books — …" in the status line instead of "Regime: no data (gap)"; the heatmap itself drawn from the snapshots.
7. ESZ6 15-second chart: "vs prev close 7614.50 (10-30)" (Friday's close on Monday), same as the 5-minute chart; no history bars among the 15-second bars.

## 6. Limits

- Everything above is offline evidence on synthetic fixtures (plus one read-only snapshot of the live hub); nothing of the new wording was seen on the live desk. The checklist is the live proof.
- Item 12's heatmap "stays empty" observation is not explained by this batch: the hub does sample columns from the Schwab book, so if the heatmap panel still draws nothing on SPY after the install, that is a separate finding (the regime strip's hatched "no data" cells cover the whole width, which may be what looked empty).
- **Install note (review 5):** the live checkout holds `docs/handoff/2026-11-02-monday-findings.md` as an untracked file with the same content this branch commits. Git refuses `git pull --ff-only` when an untracked file would be overwritten, even with identical content, so the install must move that copy aside (or delete it; nothing is lost) before the pull.
- The DOM panel's own status line still reads "regime no data (gap)" on a Schwab market (item 12 named the heatmap panel; the DOM's line is outside this batch) — one more wording item for the parent session.
- The 15-second reference does not apply symbol joins (a stock that changed its ticker inside the 3-day window, F18.04): such a chart reads "prev close: not loaded" where the 5-minute chart shows the joined close.
- Pre-existing, not changed here: the stored gamma answer is not removed when a chart stops watching gamma, so turning gamma off and on shows the previous answer until the fresh one lands.
- The item 12 sentence's last clause ("the heatmap still draws the snapshots") is what the code does; checklist item 6 must confirm it on the desk, since Kevin saw the panel as empty.
- Two paths are covered by the desk checklist only, not by a test: the chart panel telling the chart that its gamma watch has no answer yet (the loading state), and the DOM panel's wrapped disabled lines (the wrapping rule itself is tested on the chart).
