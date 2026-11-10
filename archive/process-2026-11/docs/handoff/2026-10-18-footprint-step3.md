# Footprint and bar statistics (step 3) — handoff (October 18, 2026)

Branch `feat/footprint-step3`, from main 5b5b9b9. For Kevin's review and merge; agents do not merge or push `main`.

## Scope delivered (PROJECT ordered-plan step 3; F09.01–F09.03, E02, F09.07, F09.08)

Rules were written into [STUDIES](../STUDIES.md#footprint) ([footprint](../STUDIES.md#footprint), [bar statistics](../STUDIES.md#bar-statistics), [session reset](../STUDIES.md#session-reset)) before the code.

| Area | What it does | Code |
|---|---|---|
| Delta + volume, boxes / histograms | New mode (template OF-ΔV, "volume · ±delta"); boxes or histograms for bid × ask, delta, volume, delta + volume (bars ∝ value on the visible bars' scale). | `footprint.ts histogramSpans`; `chart.ts drawFootprint` |
| No-side volume | Never given a side; a dot in bid × ask / delta, in the volume number, "no side N" in the hover. The hover's "Vol" had left it out; it now conserves sell + buy + no side. | `footprint.ts footprintCells` |
| Rows | ⌊tick / n⌋ × n, anchored at tick 0; the hover names the row's first–last price and size. | `footprint.ts` |
| Size filter | Prints or aggressive orders (the desk's `aggressiveOrders`, inside the bar) ≥ N; applied to cells, imbalances, dominant side and bar POC only; shown / total contracts and prints (orders) per bar in the hover and inspection data. History bars: "no trade sizes", never unfiltered. | `footprint.ts footprintCells, filterText` |
| Numbers, zeros, colours | Compact / full; zero as 0 / blank / –; text colour (imbalances only, by side, plain) independent of the background (delta, volume, none). | `footprint.ts cellNumber`; `chart.ts` |
| Imbalance options | Same-price comparison; zero opposite: minimum × ratio (default), never, at the minimum; the side always > 0. Defaults equal the old code (3,000 seeded footprints), so alerts, Pattern Builder and backtests are unchanged. Dominant-side highlight. | `core/orderflow.mjs imbalances` (not a fingerprinted engine file) |
| Bar POC | The desk's one rule (`finishProfile`): ties to the lower row (was: the first-traded row). | `footprint.ts footprintPoc` |
| Statistics grid | New rows: no side, orders, volume/s, trades/s, average trade / order, buy ÷ sell, COT % high / low, session volume / delta at the reset. COT anchor: first (default) or last print at the high / low. Unknown is "—": history sides without aggressor data, history delta extremes, orders / COT without trade detail, zero denominators, empty Renko bricks. Flags (correction, corrected / late, partial) in the cell and hover; the hover gives exact values, the definition and why a value is unknown. | `studies.ts barStats, sessionStats, STAT_DEFS`; `chart.ts drawStats, statHover` |
| Session reset | ETH / RTH split / custom window for VWAP, CVD, profile levels, VP-LAY, session/delta columns, the grid's session rows, and (option *End at the session reset*) imbalance-tracker zones and unfinished-auction levels. The custom window reuses `tpoCustomWindowFor` (no second definition), clipped to each ETH session; with 08:30–15:00 it equals the RTH split. | `resets.ts`; `chart.ts segmentOf, resetProfile` |

Defects found and fixed along the way (each covered by a test): the footprint hover's volume excluded no-side volume; Delta and Delta % showed 0 (not unknown) for history bars without aggressor sides; an empty Renko brick's duration was negative; history bars' delta extremes were shown as if the intrabar path were known.

`src/core/session.mjs` and every other fingerprinted replay-engine source are unchanged.

## Checks run (Kevin's PC, offline)

- `npm run typecheck` exit 0; `npm run build` exit 0.
- Full `npm test`: 609 tests, 600 pass, 9 fail (609 = main's 596 + the 13 new tests). The 9 are the pre-existing guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2); A05 passes on this PC. None is new.
- `tests/desk-replay-engine-lock.test.mjs` 2/2; no fingerprinted engine source changed.
- New `tests/desk-footprint-step3.test.mjs` (13 tests): expected values worked by hand in the comments; two independent cross-checks (default imbalance options versus the previous code; the RTH window as a custom window versus the RTH split, every 7 minutes over CDT, CST and EUREX weeks); a per-bar no-later-data check on six bar types; drawing calls, inspection data and hover on the minimal DOM.
- `tests/desk-replay-causal.test.mjs` 2/2 now includes filtered footprint cells, non-default imbalances, COT from the last print, and the segments, session rows and trackers at the ETH, RTH and custom resets.
- Mutation check: 13 deliberate rule breaks, each caught. These were: size-filter inclusiveness; the filter reading later prints; the "any" zero policy; the same-price comparison; the COT anchor; the COT % denominator; window clipping; the partial flag; the tracker reset; the POC tie; history delta extremes; row anchoring; profile-mode numbers. A check that first missed the later-prints break led to the added per-bar no-later-data test.
- Existing tests changed (shape only, no expected value removed): `tests/desk-round2.test.mjs` — the imbalance tracker's editor form now also returns `endAtReset: false`.

## Not done / open

- No browser, real-recording or live acceptance of any of this (the footprint, statistics and resets were not checked on the 2026-10-12 recording or the installed desk).
- No colour pickers per cell part; no size filter for other studies or the grid; no alert / Pattern Builder inputs for the new imbalance options or statistics rows.
- No holiday / early-close calendar for resets; segment edges are whole minutes.
- Session levels, HTF boxes, TPO, IB and footprint cells keep their own session rules (stated in STUDIES).
- An aggressive order split by a tick / volume / range bar boundary is filtered as two parts (stated).
