# fix/regime-median — TD Regime (E20): desk vs harness trailing median

October 24, 2026 · Claude Code cloud session · branch from main cacf00d · **harness only; no desk code change (`REPLAY_ENGINE_VERSION` unchanged)**. Synthetic tests; not acceptance.

## Finding answered

Screenshot review, replay CME:ESZ6 2026-10-12, target 11:58 CT: the desk strip shows Active from 11:49, the harness expects 11:50. At 11:48 desk v 1.67, harness 1.43 (d, u, raw range agree → trailing range median ≈ 3.0 vs 3.5 ticks); at 11:44 the desk shows "warming", the harness classifies.

## Verdict: harness wrong, desk matches DEFINITIONS

- **Cause.** The harness's `regimeMinutes` (`scripts/acceptance/lib/expect-studies.mjs`) cleared its history at the restart sample after the 11:32–11:34 feed gap and then **pushed that partial post-gap minute (11:34) into the baseline**; it also classified the minute the gap began in (11:32) normally. At 11:48 its baseline was 11:34–11:47 (14 ranges, even-count median 3.5); the desk's (`src/core/regime.mjs` `RegimeTracker`) is 11:35–11:47 (13 ranges, median 3.0). At 11:44 the harness had 10 minutes (11:34–11:43), the desk 9 → warming. Both already used the previous ≤ 30 minutes (current excluded) and the mean-of-two-middle even-count median.
- **Definition.** E20 "minutes containing a gap are no data", C7 "a window that would span a gap is not computed until it lies wholly after the gap", HEATMAP#regime "minimum 10 minutes, else warming up". The desk follows all three.

## Changes

- `regimeMinutes`: gap minutes from the restarts (> 5 s between samples from the earlier sample; book image / other cause at the sample; stale ≥ 5 s from the sample before the run through its last zero sample) are "no data", never enter the medians, and restart them; the gap-start minute only when it was still forming when the gap was revealed (as the desk, C5). A session change restarts without "no data". Fewer than 10 earlier minutes → "warming" (was "no data", which made every warm-up minute show ≠ in the looks table). u = mean updates/s (Σ e ÷ seconds covered, first sample's warm-up count left out) instead of Σ e ÷ 60; a minute with samples but no prints has range 0 (HEATMAP); range-only mode lists every minute and a minute without prints is "no data".
- `docs/DEFINITIONS.md` E20 Invalidation/reset: one sentence stating the trailing-median rule.
- `looks.mjs`: the E20 numbers description states the rule.

## Checks run

- `tests/acceptance-looks.test.mjs`: validation example updated (1 s samples; warm-up "warming"; a restart → "no data" then "warming"); new gap test reproducing the 3.0 / 3.5 split (11:44 warming, 11:45 first classified, 11:48 v 5/3 Active, 11:49 v 5/3.5) and a stale-book case.
- `tests/desk-heatmap-step6c.test.mjs`: the same scenario through the real `RegimeTracker` with the same hand values (lock).
- `npm run typecheck`, `npm run build`, `npm test` (see the report for the result).

## Limits / residuals

- A minute lying wholly inside a gap with no heat columns (11:33) has no desk strip cell; the harness lists it as "no data" when it holds prints, so the looks table can mark it ≠ (cosmetic).
- A book minute whose ratio is missing (no two-sided sample) is "no data" in the harness; the desk classifies it with the missing ratio false. Not seen on ESZ6.
- Not run on the recording (not in the container); the desk check is a looks run of E20 on the 2026-10-12 replay.
