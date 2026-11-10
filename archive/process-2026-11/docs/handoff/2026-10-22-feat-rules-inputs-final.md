# Rules, alert inputs and adapter sources — `feat/rules-inputs-final`

October 23, 2026 · Claude Code cloud session · base `main` feedc75 · plan build batch 1 ([plan §3 row 1](2026-10-22-remaining-rows-plan.md)) · **offline / container only: nothing here is acceptance.** No replay-engine change (`REPLAY_ENGINE_VERSION` unchanged; no file of `REPLAY_ENGINE_SOURCES` touched), no own-study calculation change (`OWN_STUDIES_VERSION` unchanged), `DEEPDELTA_VERSION` unchanged (the chart's calculation is the same; rules pass bar ends). PROJECT.md not edited.

## Definitions written first

[DEFINITIONS B1–B5](../DEFINITIONS.md#rules-inputs-final) (TradeDesk's own; Kevin may change them), each with the validation example the tests use:

- **B1** Deep Delta "Order" in rules and alerts: the chart's Order calculation with the rule's bar ends (never "so far"); the alert engine has its own per-order feed subscription and judges a bar only once the feed is final through its end (≤ 1 s, the feed's reconcile window).
- **B2** Register studies and runtime study modules as rule inputs (same `computeStudy`); the hub loads trusted modules too (untrusted never run in the hub); a failing module is unknown for that run with its reason.
- **B3** Study alerts on register studies, module studies and studies of an MBO-derived input (server form `input: { mbo: { f, p } }`).
- **B4** Dynamic POC as a rule / alert output `dpoc` (poc, vah, val; `va` 50–95): the chart's contributions + `finishProfile`, reset at the trading session; an alert from a chart with the RTH split or a custom reset is refused with that reason.
- **B5** Registered adapter sources in alerts, journal analysis records and saved replays; entries of a source not registered now are kept (never deleted or "damaged file"); the Replay panel lists every recorded source; the journal never treats a synthetic-realtime source as a real price path.

## What was built, per row

| Row | Built | Files |
|---|---|---|
| **F15.03 / E12** Deep Delta "Order" | Refusal at `pattern.mjs:320` removed; Order accepted (`needs` orders + mbo); evaluated from `ctx.orders` (a run's frozen copy / the alert engine's mirror) or the tape's attached feed, with explicit bar ends (`orderDeltaBars(…, ends)`, `deepDelta` `cfg.ends` / `cfg.orders`); unknown with the reason without a feed. Pattern Builder offers Order (disabled with the MBO reason when the market has no MBO book), captures a copy of the store's feed with each run and renews the demand. | `src/core/pattern.mjs`, `deepdelta.mjs`, `orderfeed.mjs`, `src/desk/backtest.ts`, `panels/backtest-panel.ts`, `panels/pattern-editor.ts` |
| **F15.03 / E12** register + runtime-module inputs | `STUDIES` now holds every register study and the rule-only `dpoc`; module studies are looked up live (`studyOf`, `ruleStudies`); text settings checked; module failures → unknown + note. Editor lists them (a saved rule naming a removed module shows "(not installed)"). Saved rules re-checked when modules change (`PatternStore.recheck`). | `src/core/pattern.mjs`, `studylib.mjs` (`RULE_STUDIES`), `server/desk/patterns.mjs`, `panels/pattern-editor.ts` |
| **F08.08** study alerts | Server: register / module / `dpoc` studies validate (they were refused because the rule table lacked them); `input: { mbo }` accepted at any depth; Order rules get the engine's feed and wait for final rows. Browser: `studyAlertStudy` turns an `mbo:` source into the MBO input; `chartStudyAlert` accepts Dynamic POC (ETH charts). Hub loads trusted study modules from `runtime/tools` at start and every 5 s on a catalog change. | `server/desk/alerts.mjs`, new `server/desk/rule-sources.mjs` (`AlertOrderFeeds`, `ServerStudyModules`, `sourceChecker`), `server/desk/service.mjs` (wiring only), `src/desk/alert-rules.ts`, `panels/chart-panel.ts` |
| **Dynamic POC** rule output | New `src/core/dpoc.mjs` (`levelContributions` — now also used by `levels.ts contributions`, one rule — `developingProfile`, `DPOC_STUDY`). Tested equal to `sessionLevels` developing values, including a bar split at the session edge. | `src/core/dpoc.mjs`, `src/desk/levels.ts`, `src/core/studylib.mjs` |
| **F17.04** adapter sources | Alerts (`normaliseRule` with `isSource`; load keeps unregistered), journal `cleanAnalysis` (`isSource` through `journalRequest`), `parseSavedReplays` (any source id), `openReplay` refuses an unregistered source by name, Replay panel lists recorded / adapter sources, journal marks and price paths accept non-synthetic adapter sources. Round trip tested: record `xconst` lines → open replay → seek → save → new desk → Reopen at the saved position. | `server/desk/alerts.mjs`, `journal-store.mjs`, `service.mjs`, `panels/replay-panel.ts`, `panels/journal-panel.ts` |

Docs updated in place: PATTERN.md §6 note, STUDIES.md Dynamic POC, TOOLS.md §6, ADAPTERS.md §5, ACCEPTANCE.md (matrix regenerated).

## Tests

- New `tests/desk-rules-inputs-final.test.mjs` (11 tests): B1 hand example (−1, +4; ranges; equals the chart's calculation on complete bars; the chart's "so far" 13 vs the rule's 4; not-final / no-feed unknown), Order alert waits for final rows, `AlertOrderFeeds` subscribe / receive / release on a real `DeskService` + `Market` MBO book; B2 register (`tddeltapct` 50 %) and module (`range` 5, 2, 6) inputs, removal, over-budget module unknown; B4 Dynamic POC hand values and equality with `sessionLevels`; B3 dialog and server normalisation, SMA-of-stop-runs alert fires on the hand bar; hub module loading (trusted / untrusted / removal); B5 alerts / journal / saved replays / unregistered refusal; adapter replay round trip; harness `dpocExpect` by hand.
- Fail before: on `main` the new file fails at load (no `studyOf` / `ruleStudies` / `dpoc.mjs` / `rule-sources.mjs`); on the old behaviour each refusal it removes was asserted by the earlier tests below.
- Earlier tests updated for intended changes: `desk-pattern-deepdelta` (Order accepted; unit list), `desk-studies-step5` (Order accepted, needs the feed), `desk-residuals-chart2` (MBO input now an alert input).
- `npm run -s typecheck` clean; `npm run -s build` OK; full `npm test`: **1270 tests, 1257 pass, 13 fail** = the 12 known guarded-environment failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3) + `desk-studies-step5` "magnitude bands…" (asserted the old Order refusal; fixed afterwards, file re-run 16/16).

## Acceptance harness (container only)

New check **PL-PATTERN-INPUTS** (`scripts/acceptance/checks/platform.mjs`, F15.03 + E12 in matrix.mjs): in the Pattern Builder editor the register studies and `dpoc` are offered, Deep Delta offers Order; the rule *close > Dynamic POC (poc)* is run on 5-min bars (long, exit after 3) and every hit (bar time, ticks), complete bars and exit-pending must equal `dpocExpect` — the harness's own developing POC from the recorded prints (per 17:00 CT session, ties → lower price), no desk code.

Container run: hub from this branch on a temp runtime (`TRADEDESK_DESK_RUNTIME=<scratch>/rt`, `TRADEDESK_DESK_AUTOCONNECT=0`, `TRADEDESK_PORT=8790`), `make-fixture.mjs --minutes 150` (12 instruments, 1.23 M lines), headless Chromium `/opt/pw-browsers/chromium`, `--source sim --at "2026-10-12 10:30:00"`:
- `--only PL-PATTERN-INPUTS,PL-PATTERN-RULE`: **3 PASS** (PL-PATTERN-INPUTS 32 hits = expected 32, 37 complete bars, 3 exit-pending; PL-PATTERN-RULE; HARNESS-RESTORE).
- `--perturb PL-PATTERN-INPUTS`: **FAIL** as intended.

## Open items / limits

- Order coverage starts when the feed starts (browser: when a window first asks; alerts: when the alert first reads it), so a backtest of Order shows unknown for earlier bars and a first run after linking may be all unknown ("asked for now"). Live check needed (MBO market).
- An Order alert is judged up to ~1 s after its bar closes (feed reconcile window) — by definition B1.
- Hub-side study modules: bundles are imported as ES modules from `runtime/tools/<id>/bundle.js`; that works where `runtime/` sits inside the repo (package `"type": "module"`, Kevin's layout). A runtime folder outside the repo would need `.mjs` bundles — reported per module ("failed") in that case.
- Dynamic POC alerts are refused on RTH-split / custom-reset charts (rule resets at the trading session); a reset setting for the rule output could be added later.
- No desk defect found outside this batch.

## Desk commands for the PM

```
git fetch && git checkout feat/rules-inputs-final      (or merge), npm ci, npm run build, TradeDesk.cmd stop / start
node --test tests\desk-rules-inputs-final.test.mjs tests\desk-pattern-deepdelta.test.mjs tests\desk-studies-step5.test.mjs tests\desk-residuals-chart2.test.mjs
node scripts\acceptance\run.mjs --suite platform --only PL-PATTERN-RULE,PL-PATTERN-STATS,PL-PATTERN-COSTS,PL-PATTERN-INPUTS --channel chrome --headless
node scripts\acceptance\run.mjs --suite platform --only PL-PATTERN-INPUTS --perturb PL-PATTERN-INPUTS --label container   (harness self-test only, never --label desk)
```

Desk checks (≤ 10, live RTH with MBO on ESZ6):
1. Pattern Builder on live ESZ6: Deep Delta → Order offered; run a 1-min rule after the feed has run ≥ 5 min: later bars have values, earlier ones unknown with the note.
2. Alert from that rule (pattern alert, 60 s): fires ≤ ~1 s after a matching bar closes; the event's bar time is the completed bar.
3. Chart (ETH reset) with Dynamic POC → Alert on this study → POC, "close crosses above": saved; same on an RTH-split chart: refused with the reason.
4. Chart SMA 2 of "MBO-derived: stop-run contracts" → Alert (value crosses above 10): saved (was refused).
5. Chart Important Levels (`lib:tdimportant`) → Alert on PDH cross: saved and fires on a cross.
6. Install a trusted study module (Manage tools) → within 5 s it appears in the Pattern Builder study list and as an alert study; remove it → saved rules naming it show invalid, nothing deleted.
7. Replay panel: source list unchanged on the desk (no adapters registered by the hub today).
