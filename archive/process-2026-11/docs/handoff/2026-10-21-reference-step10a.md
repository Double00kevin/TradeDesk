# Wave 3 — `feat/reference-step10a` (F17.01, F17.02, F17.03, F17.05, F18.05, F01)

Branch from main 609d480, October 22, 2026 (cloud session, offline only; no provider, login or data access). Rules: [docs/REFERENCE.md](../REFERENCE.md). **Offline-verified only: no desk, browser, recording or live acceptance.**

## Visible outcome

- **Instrument picker (F17.01).** Every search row shows asset, venue and contract (month/year or right/strike/expiry) with exact / expired / several-venues badges; exact first, expired last. "Contracts…" (or shift-click a product button) browses a product's cycle months with last trading days (estimated, labelled), the latest expired and the front contract; "Listed contracts from <source>" fetches the source's reference rows. A typed text is selected only if it names one exact contract or a US ticker — a product code (NQ), an ambiguous one-digit year (CLZ5 in 2026: Dec 2025 expired or Dec 2035), a symbol listed on several venues or an unknown symbol is no longer silently added; the reason is shown. Clicking an ambiguous-year row looks up reference data to settle it. ⓘ opens instrument details.
- **Instrument details (F17.02, F17.03, F18.05, F01).** Contract and last trading day with its basis, currency, price unit, point value, tick table (variable bands), exact tick value, notation, quantity unit, specification basis; the capability matrix (13 capabilities, state and reason) and every desk feature as enabled / limited / disabled with the reason; for options, the contract policy (exercise, settlement AM/PM, expiry instant and zone, multiplier, deliverable, adjusted flag).
- **Scanner (F17.03, F17.05).** New Contract column (month/year, ✕ when expired; tooltip with last trading day and basis) and Data column (`TSQDMHG`, lower case conditional, `·` unavailable; tooltip lists limited/disabled features and why); per-row ⇄ (send to the group's correlation panel, opening one if none) and ⓘ; "Compare top 6".
- **Correlation (F17.05).** Scale selector: % change, indexed = 100, own price scales, mapped by ratio at the anchor, mapped by an FX rate (rate, pair, source, as-of entered and kept in the panel state; refused without them). A caption states the anchor time, ratios or FX rate/source/as-of. Own link group; "From scanner" takes the scanner's top six.
- **Treasury display (F01).** Negative treasury values keep their sign on the whole: −16/32 shows `-0'16` (was `-1'16`), −1/64 `-0'00.5` (was `-1'31.5`). Used in alert messages and price text.

## Changes

- New, not replay-engine sources: `src/core/reference.mjs` (series table, last-trading-day rules, contract identity/ambiguity, browsing, search annotation, typed-text decision, PriceIncr bands, exact tick stepping/counting, tick value, notional, money, fractional format/parse, quantity units, `instrumentSpec`), `src/core/capabilities.mjs`, `src/core/overlay.mjs`, `src/core/contract-policy.mjs` (reuses `zonedTimeMs` from `src/core/gex.mjs`), `src/desk/instrument-info.ts`, `docs/REFERENCE.md`.
- `src/core/instrument.mjs` (fingerprinted): one line in `formatTick` (negative treasury sign). **`REPLAY_ENGINE_VERSION` 5 → 6** with fingerprint `23e0eda2…9abe0` in `server/desk/keyframes.mjs`: the file is fingerprinted, so any byte change needs a new version; replay state is digest-identical (formatTick only formats text and a negative treasury price never occurs on a market's own prices). Everything else went into the new modules so the engine source changed minimally. Other wave-3 engine bumps also claim 6; Claude re-bumps at merge.
- `src/desk/context.ts`: picker rewritten as above; coordinated-discovery bus (`joinCompare`, `sendCompare`, `discovery`). `src/desk/panels/scanner-panels.ts`: scanner columns/actions, correlation scales/FX/link group. `src/desk/desk.css`: styles for the above.
- Tests: new `tests/desk-reference-step10a.test.mjs` (10 tests, hand-worked values, actual picker and scanner code on the fake DOM); `tests/desk-core.test.mjs` extended (negative treasury, ZT/ZF fractions). Not touched: market.mjs, service.mjs, chart.ts, chart-panel.ts, dom-panel.ts, store.ts, gex.mjs, schwab.mjs, PROJECT.md.

## Checks actually run

- `npm run typecheck`: 0 errors. `npm run build`: passes (existing chunk-size warning only).
- `node --test tests/desk-reference-step10a.test.mjs`: 10/10. Hand-worked: last trading days for ES, CL, MCL, CL Jan 2027, NG, RB, GC, ZT, ZN, ZC, 6E, 6C, BTC, FGBL (Dec/Oct 2026 calendars); tick values ZN 15.625, ZT/ZF 7.8125, CL 10, 6E/6J 6.25, ES 12.5, SI 25, RB 4.2, FDAX €12.50; ZN 112'00 → 112'16.5 = 33 ticks and four typed forms of 112.515625; CL 71.23 → 70.98 = −25 ticks, 2 lots notional $142,460.00; 6E 1.08500 → 1.08750 = 50 ticks; variable tick 4.00 → 6.00 = 24 ticks, 5.00 − 1 = 4.95, 4.95 + 2 = 5.25; SPXW 6 Nov 2026 21:00 UTC (after DST), SPX AM 16 Oct 13:30 UTC, AAPL 16 Oct 20:00 UTC; overlay %, indexed, ratio ×10, FX ×1.08.
- Reverted-change checks: the picker test fails on main's `context.ts` (NQ was selected as `sim|CME:NQ`); the negative-treasury assertions fail on main's `formatTick` (`-1'16`); the other tests exercise modules that do not exist on main.
- Full `npm test` (after `npm run build`): 739 tests, 727 pass, 12 fail — exactly the known guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). `tests/desk-replay-causal.test.mjs` and the engine-lock test (v6) pass. (Run before building, main also fails the three `workspace-launch` tests on a missing `dist/`; they pass once built.)
- Edge cases covered: contract rolls (front moves to the next cycle month after the estimated last day; CL's front is two months out), expired contracts (selectable, labelled), unknown exchanges and roots (reported, nothing mapped), a known root on the wrong venue, impossible reference dates, ambiguous years with and without reference data, off-grid prices (refused, not rounded), replay capability "as recorded", no future data (nothing here reads market data; replay causal test passes).

## Limits

- Built-in last trading days ignore exchange holidays (no calendar source; external blocker): e.g. CL Jan 2027 shows 22 Dec 2026 (est.). Reference data wins whenever present. Listing horizons for one-digit-year ambiguity are TradeDesk estimates.
- The market engine still uses the smallest PriceIncr increment as its grid (market.mjs/service.mjs are other lanes); band-aware tick counts and tick values are in the new helpers and the details dialog, not yet in chart/DOM/footprint tick counts. Rithmic `INC` operator strings were not observed; bands are taken as half-open regardless.
- The capability matrix is provider documentation plus observed book/MBO/aggregation states; entitlements themselves are not verified (no provider access). DOM, chart and heatmap panels do not yet show the disabled-feature reasons (other lanes; `featureState` is ready for them). Schwab's per-quote `delayed` flag is not captured by schwab.mjs today, so the realtime row shows the documented rule unless a caller passes it.
- Option policy: futures-option exercise style and expiry time are left unknown unless the provider supplies them; Rithmic's `expirationTime` zone is not documented, so it is not converted. Index-class rules are TradeDesk's table.
- FX mapping uses one user-entered fixed rate, not a rate series; there is no FX data source (no new data spending).
- No browser/desk check; the fake-DOM tests exercise the code paths, not layout.

## Desk checklist (≤10, on the 2026-10-12 replay and the live picker)

1. Picker: type `NQ` → Select: nothing added, toast says it is a product code; NQ button still resolves the active contract.
2. Picker: type `ESZ6` → row shows Future · CME · Dec 2026 · last trade 2026-12-18 (est.); Select adds it.
3. Picker: `Contracts…` → CL: latest expired, front, next months with estimated dates; "Listed contracts from rithmic" shows the source's rows with reference expiries.
4. Picker: type `CLZ5` → ambiguous row; clicking it looks up reference data (or explains); Select does not add it.
5. ⓘ on ZN: tick 0.015625, tick value $15.625, notation 112'16.5, last trading day; capability table matches the Rithmic route (MBO conditional/aggregator state).
6. Scanner on the replay group: Contract and Data columns present, Data tooltip says "As recorded"; on a Schwab stock row footprint/DOM are listed as disabled with reasons.
7. Scanner ⇄ on two rows → correlation panel of that group gets them (opens one if needed); "Compare top 6" sends the sorted rows.
8. Correlation: switch scales (%, indexed, own, ratio) — caption shows the anchor time / ratio; FX mode without a rate shows the refusal text, with EUR→USD rate, source and as-of it plots and captions them (needs a EUR instrument such as FDAX, otherwise "no FX mapping needed").
9. Replay seek on the 2026-10-12 recording still works (engine v6: existing v5 keyframes are not reused, first seek is cold).
10. An alert on a treasury level still reads normally (positive prices unchanged).
