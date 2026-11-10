# Handoff — `feat/own-studies-step11b` (step 11b: TradeDesk's own context / chart studies)

Branch from `main` 609d480 (October 22, 2026 cloud session). Offline-verified only: synthetic and simulated-recording tests. No desk, real-data or Windows acceptance has been run.

## Visible outcome

The chart's *Studies* menu gains TradeDesk's own studies, each labelled "(TradeDesk definition)" and built exactly as [docs/DEFINITIONS.md](../DEFINITIONS.md#context) (`TD_DEFS 1`) assigns to batch 11b:

| Item | Chart study | Shown |
|---|---|---|
| F08.07 / E09 TD Effort zones | `lib:tdeffort` | lower pane: z histogram, effort average, effort; price pane: buy / sell zones over the bar's value area |
| E11 TD Opening Range Projections | `lib:tdorp` | OR box with R multiples and break shares; three up / three down projection lines |
| E04 profile swing (completion) | *Session volume profiles → Swing legs* | reversal in ticks / percent / ATR multiple; per-leg confirmation and statistics in the status dialog |
| Auction Gap Tracker | `lib:tdagap` | gap zone with fill % / filled / past fill share |
| Confluence Identifier | `lib:tdconfluence` | bands where ≥ 3 source types meet, members listed, provisional while a member develops |
| Divergence Detector (TD) | `lib:tddiv` | "bear div (vs …)" / "bull div" at swing 2, at its confirmation |
| FVG Identifier (TD) | `lib:tdfvg` | FVG boxes, 50 % mitigation, filled |
| Gap Detector (TD, bar to bar) | `lib:tdgap` | remaining part of each gap |
| Session Imbalance | `lib:tdsessimb` | lower pane: ratio and imbalance counts; price pane: developing stacked session zones |
| Shift Candle | `lib:tdshift` | ▲ / ▼ (hollow on the forming bar) |
| Swing Point (TD, 2/2) | `lib:tdswing` | swing marks, optional lines until taken out |
| Volume Swing (TD) | `lib:tdvolswing` | per-leg label (volume, Δ, duration, ticks, per tick); lower pane values |
| Imbalance Rejector | `lib:tdimbrej` | zones, rejection marks, failed zones faded |
| Inverse Cyber Cycle two-line | `lib:icycle2` (conventional library) | A, B and the cross in a lower pane |

## Changes

- `src/core/ownstudies.mjs` (new): the 12 own-definition studies (`OWN_STUDIES`, `OWN_STUDIES_VERSION` 1), the shared E04 leg helpers (`swingLegs`, `legStats`, `reversalOf`) and `confluenceClusters`. Own registry because their outputs carry units the conventional unit test cannot model (volume per tick, counts) and they need sides / rows / the session table; every output declares its unit.
- `src/core/profile.mjs` (new): `finishProfile` moved from `src/desk/studies.ts` unchanged, so core studies use the desk's one value-area definition; `studies.ts` now delegates to it (same signature and type).
- `src/core/studylib.mjs` (`STUDYLIB_VERSION` 4): `studyDef` resolves both registries in `computeStudy` / `checkStudyParams` / `studyParams` / `outputUnit`; `computeStudy` passes `segmentOf`; Zig Zag `mode: 'atr'` (`atrMult`, `atrLength`; the reversal function now also receives the swing bar's index); `icycle2`; exports `zigzagPivots`, `swingPoints`, `trueRangeAtr` for reuse.
- `src/desk/profiles.ts`: swing legs use the shared leg helpers; reversal modes (`revMode`, `revPercent`, `revAtr`, optional — older saved studies stay ticks); per-leg notes with confirming bars / times and statistics; whole-bar rule stated; the developing leg's provisional revision stated.
- `src/desk/chart/study-defs.ts`: own studies registered as `lib:<id>`; lookups through `studyDef`; VP-LAY fields for the reversal modes (additive).
- `src/desk/chart/chart.ts` (registration only, no new drawing code): `studyDef` lookups; `segmentOf` passed to studies; price-pane lines only for `level` outputs of own studies; per-output histogram flag; the existing `drawLibMarks` also called for pane studies flagged `priceMarks`; swing-layout time formatter.
- `docs/STUDIES.md`: [own studies](../STUDIES.md#own-studies) table and [E04](../STUDIES.md#e04); the BLOCKED questions replaced by pointers; `icycle` / Zig Zag rows.
- Tests: `tests/desk-own-studies-step11b.test.mjs` (new, 21 tests); `tests/desk-replay-causal.test.mjs` extended (own studies at five replay clocks, with a data-present check).

## Definition decisions made while building (Claude, within the October 21 delegation)

- **Forming bar.** The newest bar given to a study is treated as forming: events on it are provisional (hollow / "(forming)"); outputs at a bar are final once it is complete. TD Effort makes no zone from the forming bar (its definition: "provisional z only").
- **Session Imbalance zero rule: `skip` by default.** The definition's example (5000 has ask 300 and no row below) requires the edge row not to count; under the footprint's default `minimum` rule it would. `minimum` / `any` stay selectable.
- **Opening range bars** are those *starting* in [open, open + M); "missing the opening range" = no bar in its first tenth; coverage = last bar's last trade − open ≥ 80 % of regular hours.
- **Imbalance Rejector window**: the touch bar and the next 3 bars.
- **Leg duration**: first bar's start to the last bar's last trade.

## Checks actually run (this session, Linux cloud container, Node 22.22.0)

- `npm run typecheck` — clean. `npm run build` — clean (the existing chunk-size warning only).
- `node --test tests/desk-own-studies-step11b.test.mjs` — 21/21 pass. `tests/desk-replay-causal.test.mjs` — 2/2 pass (own studies compared at the five clocks; data present after the first hour).
- Full `npm test` on this branch (final code): **750 tests, 738 pass, 12 fail — exactly the 12 known guarded-environment failures** (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).
- Baseline `npm test` on unmodified `main` 609d480 (run from a separate git worktree in the same container): 729 tests, 15 failures — the same 12 plus 3 shared-host launcher tests that failed only there (likely the worktree's path); they pass on this branch in the repository folder.
- An earlier full run caught one regression of mine (`desk-profile-layouts` saved-settings test enumerates the layout settings exactly): fixed by making the new swing reversal fields optional (absent = ticks), so older saved studies and that test are unchanged.

## Limits (open)

- **Pattern Builder rules and server study alerts do not read the own studies yet** (`pattern.mjs` and `server/desk/alerts.mjs` list the conventional library only; `icycle2` is in the conventional library and is available to rules).
- **C6 corrections:** bar studies recompute from the rebuilt bars; a confirmed signal changed by a correction is not marked "revised (correction)" / "withdrawn".
- **C7 gaps:** bar studies see a recording gap only as missing bars (Effort's window turns null); no "> 5 s while open" gap rule for bar studies.
- **Confluence:** gamma levels (call / put walls, zero cross) are not sources yet — the chart study gets bars only; `confluenceClusters` accepts them when a caller supplies them. VWAP is from price rows (history without rows: no VWAP source).
- **Divergence:** Deep Delta is not offered as the indicator (CVD and RSI only).
- **Session Imbalance:** no marks on the session profile edge (profile-column drawing is outside this lane); zones are on the price pane.
- **E04:** the developing leg's dashed outline and the hover statement are not built (chart drawing outside this lane); the statements are in the status dialog notes.
- **ORP:** no holiday / early-close calendar (sessions shorter than 80 % are skipped); bars longer than the opening range blur its end.
- No real-data, Windows or desk acceptance.

## Desk checklist (≤ 10, 2026-10-12 replay, ES or NQ 1-minute)

1. Add *TD Effort zones*: z histogram and average in a lower pane; zones appear on the price pane only for completed bars.
2. Add *TD Opening Range Projections* with *minSessions* 1 (or with ≥ 20 sessions of history): OR box at 08:30–09:00 CT, levels from 09:00 to 15:00, label readable.
3. VP-LAY *Swing legs*, reversal mode ATR ×3: legs appear; the status dialog lists each leg's swings with confirming times and statistics.
4. *Auction Gap Tracker*: the 10-12 RTH open gap zone and its fill % / filled label.
5. *Confluence Identifier*: at least one band with its member list; "(provisional)" while VWAP / dev POC is a member.
6. *Session Imbalance* in a pane: ratio moves; stacked session zones on the price pane change while developing.
7. *Divergence (TD)*, *FVG (TD)*, *Gap (TD)*, *Swing Point (TD)*: marks / zones appear only from their confirming bar when stepping the replay.
8. *Shift Candle* and *Imbalance Rejector*: hollow / "(forming)" on the newest bar, solid after it completes.
9. *Inverse Cyber Cycle two-line*: two lines and cross markers in one pane.
10. Seek back and forward across 10:00: every own study draws the same as before the seek.
