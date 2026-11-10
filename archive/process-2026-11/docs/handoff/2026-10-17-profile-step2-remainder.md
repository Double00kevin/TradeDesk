# Profile step 2 remainder — handoff (October 17, 2026)

Branch `feat/profile-step2-remainder` (commit 5ce7f45 and this report), from main bf22032. For Kevin's review and merge; agents do not merge or push `main`.

## Scope delivered (PROJECT ordered-plan step 2; F09.04, F09.05, F09.06, F18.01)

Rules are in [STUDIES](../STUDIES.md#profile-layouts) (session profiles) and [STUDIES](../STUDIES.md#tpo-periods) (TPO), written before the code.

| Area | What it does | Code |
|---|---|---|
| Fixed profile column | VP-LAY *Placement → In the fixed profile column*; *Profile columns → Session profiles (VP-LAY)*. Equal slices beside the price axis, oldest left, newest kept when they do not fit (‹N); hovered like the at-bar profiles. | `chart.ts drawLayoutColumn` |
| Ratio / imbalance modes | Ratio = larger aggressor side ÷ smaller, (ratio − 1)/(cap − 1) of the half width toward the larger side. Imbalances = the footprint's own diagonal rule (`core/orderflow.mjs imbalances`) on the display rows. | `profiles.ts rowRatio, rowImbalances` |
| Levels on every scope | POC/VAH/VAL; naked POC (and VAH/VAL) of complete profiles until a trade at the price after the profile's end (next session / range end / last bar); nodes per profile. | `profiles.ts layoutLevels`; `levels.ts firstTouch` |
| TPO custom windows | Session → Custom: daily HH:MM–HH:MM exchange time per trading date; overnight windows start the day before; DST-skipped/repeated times stated. | `tpo.ts tpoCustomWindow*`, `windowSpec` |
| IB on the TPO | First n periods of each single window; developing / completed / incomplete; not on composites. Equals the Initial Balance study for the same window (tested). | `tpo.ts tpoIb` |
| Excess, ledges | Extreme = excess (tail) / poor / neither; ledge = ≥ L equal counts ≥ 2 with a smaller neighbour inside the profile. | `tpo.ts tpoLevels` |
| Naked TPO POCs | Newest N complete windows' TPO POC until a trade at it from the window's end. | `tpo.ts tpoNakedPocs` |
| Split scrolling | Mouse wheel over the split columns; offset from the newest; ‹N / N› markers; view state. | `tpo.ts tpoSplitWindow`, `chart.ts wheel` |

`session.mjs` and every other fingerprinted replay-engine source are unchanged; the custom-window code lives in `tpo.ts`.

## Checks run (Kevin's PC, offline)

- `npm run typecheck` exit 0; `npm run build` exit 0.
- Full `npm test`: 596 tests, 587 pass, 9 fail. The 9 are the pre-existing guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2) — identical to main bf22032 on this PC before the branch (576 / 567 / 9). A05 passes on this PC.
- `tests/desk-replay-engine-lock.test.mjs` 2/2.
- New: `tests/desk-profile-step2.test.mjs` 10/10, `tests/desk-tpo-step2.test.mjs` 10/10 — expected values worked by hand in the comments. `tests/desk-replay-causal.test.mjs` 2/2 now includes the new outputs.
- Mutation check: 6 of 7 deliberate rule breaks fail the new tests; the 7th is an equivalent mutant.

## Not done / open

- No browser, real-recording or live acceptance.
- Custom windows are TPO-only; no holiday / early-close calendar.
- Not built: IB on composites, naked TPO VAH/VAL, developing (per-bar) levels on the new scopes, scrolling side-by-side TPO sessions, saving the split scroll position, a floating profile panel.
