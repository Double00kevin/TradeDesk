# Options step 8a — profiles, selectors, activity levels, conventions and as-of history

Branch `feat/options-step8a`, from `main` c2279fa (October 21, 2026). Rows: F14.01 / E21, F14.03 (split profiles; the historical GEX heatmap is E28, later wave), F14.13 (as-of history from TradeDesk's own captures), E22, E27. Offline only: no Schwab or Rithmic calls were made; nothing was installed on the desk.

## Visible outcome

The **Options gamma (GEX)** panel gains a second toolbar:

- **Weight:** GEX, open interest, volume, gamma × OI, gamma × volume (E21).
- **Split:** net, calls / puts, by expiry (stacked, colour per expiry) (F14.03).
- **Expirations:** nearest 2, 0DTE only, all ≤ 45 days, or any listed date; **strike range:** 20 / 40 / 80 nearest, ± 2 / 5 / 10 %, all (F14.01). The existing source selector (automatic / Schwab / options on this future) is unchanged.
- **Units:** $ per 1 % move (default), $ per 1.00 move (TTD-V2 units), underlying units per point; **sign model:** +calls / −puts or gross (E27).
- **As-of:** "Live / current" or any captured chain time (shown in New York time with EDT/EST) (F14.13). Replayed charts follow the capture at or before the replay position.
- A coverage line: strikes, paired / call-only / put-only (PARTIAL flag), gamma provider / modelled-from-IV / none, zero and missing OI, missing volume, and excluded counts (expired, non-standard, > 45 days, bad rows).
- **Activity levels** table (E22): Call / Put / Total #1–#3 for the chosen weight, projected to the chart price.

The chart's gamma levels and GEX column are unchanged (TTD-V2 near2_40, units per 1.00 move).

## Changes

- `docs/OPTIONS.md` (new): written rules first — sources and contract identity, as-of, expiry handling (PM 16:00 / AM 09:30 New York, DST-exact), inclusion and coverage, selectors, weights and splits, GEX units and sign models, cumulative-strike vs spot-repricing, activity-level ranking, capture storage and the no-future rule, what CME futures-options data would add, and the hand-worked values the tests use.
- `src/core/gex.mjs`: `selectChain`, `contractValue`, `optionProfile`, `activityLevels`, `optionExpiryMs`/`zonedTimeMs`/`nyDateOf`, `chainContracts`, `packChain`/`unpackChain`, unit/sign/weight tables. Existing functions untouched.
- `server/desk/schwab.mjs` (read path only): `normaliseChain` also keeps `totalVolume`, `volatility` (÷ 100), `settlementType`, `isNonStandard`.
- `server/desk/gex.mjs`: `ChainStore` (captures under `runtime/options-chains/<SYMBOL>/<NY date>/<capturedAt>.json.gz`, ratios.jsonl, 30-day retention); each fetched Schwab chain is captured (write failures reported in the panel); `GexService.chainFor` (current, as-of or replay-position chain, recorded futures/ETF ratio); the CME board keeps its last priced chain for the panel.
- `server/desk/service.mjs`: one new message case `gex-chain` beside `gex-watch` (not the history path).
- `src/desk/store.ts`: `requestChain`, `OptionChainReply`, `stamp` on `GexResult`. `src/desk/panels/gamma-panel.ts`: the controls, profile drawing, coverage and activity levels.
- `tests/options-profiles.test.mjs` (new, 11 tests). No existing test changed.

## Checks actually run (cloud container, Linux, Node 22.22)

- `npm run typecheck`: 0 errors. `npm run build`: built (the existing chunk-size warning only).
- `npm test`: 672 tests, 660 pass, 12 fail — exactly the known guarded-environment failures S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3. (Before the change on the same container: 661 tests, the same 12 plus 3 `workspace-launch` failures that only need `dist/`, which pass after `npm run build`.)
- New tests: hand-worked GEX units/signs; one as-of spot for all strikes; parity with TTD-V2's stored per-strike net GEX on the real 2026-10-02 QQQ/SPY chains (× 0.01 for per-1 %), plus an independent OI sum; modelled gamma from IV (0.0695484408 EDT; 0.1895493115 across the 2026-11-01 DST change, where a fixed offset gives 0.1905340986); PM/AM expiry boundaries; selectors/coverage on a partial chain with zero/missing OI, non-standard and bad rows; E22 ranking and ties; Schwab field mapping; capture store across DST day folders, at-or-before (never later), retention; GexService capture → current / as-of / replay with recorded ratio and reported write failure; simulator options-on-future chain in futures units.
- Mutation checks (each reverted after): fixed EDT offset (2 tests fail), strike² instead of spot² (4), late expiry cut (1), returning a later capture (2), accepting −999 gamma (2); lane files reverted to `main` → the new file fails.
- Headless Chromium on the built desk with the simulator (hub on 127.0.0.1:8799, scratch runtime): ESZ6 options-on-future panel rendered OI calls/puts and GEX by-expiry in futures units, coverage and activity levels; no page errors. This is a smoke check, not desk or Windows acceptance.

## Limits

- Offline evidence only: synthetic chains, the 2026-10-02 V2 fixture (no volume or IV in it) and the simulator. No real Schwab chain was fetched; the volume/IV/settlement/non-standard field names follow the schema in `docs/SCHWAB_TRADER_API_REFERENCE.md` and are unverified against a live response (same open point as its item 19).
- Captures happen only while a gamma view watches the market (≤ 1 per minute per symbol); capture size per day is unmeasured. Options-on-future (CME) chains are not captured and carry no volume.
- As-of views show activity levels only; the TTD-V2 GEX levels stay live-only. A future's as-of view needs a ratio recorded with that capture, otherwise it shows ETF strikes and says so. A replay follows captures at minute granularity.
- Not in this batch: spot-repricing zero-gamma (E24) and the chart lower pane — branch `feat/options-step8b` (wave 2); the historical GEX heatmap (E28); classified/observed positioning and licensed related-market data (appendix). A chosen specific expiry date falls back to "nearest 2" when the panel reopens.
- CME futures-options entitlement may be missing on the account; what it would add is in `docs/OPTIONS.md` §1.

## Desk checklist (Claude, after merge; ≤ 10)

1. Gamma panel on NQ (Schwab, live): weight/split/expiry/range/units/sign controls change the profile; no errors.
2. QQQ at its strikes: per-1 % net in the panel equals TTD-V2 per-1.00 net × 0.01 for one strike (compare with the chart GEX column).
3. Coverage line shows sensible counts; PARTIAL appears for a 0DTE-only selection on a day with no 0DTE.
4. Volume and IV arrive from the real Schwab chain (volume weight non-empty; "modelled from IV" only where gamma is missing).
5. `runtime/options-chains/QQQ/<today>/` gains about one file per minute while the panel is open; size per file noted.
6. As-of: pick an earlier capture; the header says AS-OF with its EDT/EST time; levels table explains live-only.
7. NQ as-of capture uses the recorded ratio (prices near the then NQ price).
8. Replay of the 2026-10-12 recording: the panel shows "no capture" for that date (none stored) rather than later data.
9. Activity levels (Call/Put/Total #1–#3) match the tallest bars of the profile.
10. Chart gamma levels and GEX column unchanged versus before the install.
