# Handoff — `feat/own-studies-step11c` (options studies), October 22, 2026

Base: `main` at 688f15d (includes options 8a and 8b). Claude Code cloud session; offline only — no Schwab, Rithmic or other provider call, no data spending. Definitions: [DEFINITIONS § options](../DEFINITIONS.md#options) (TradeDesk's own, `TD_DEFS 1`; no vendor equivalence). Rules added to [OPTIONS](../OPTIONS.md) §17. Nothing here is desk, recorded-session or live acceptance.

## Visible outcome

Gamma panel → new **Canvas view** selector (default *Strike profile*, unchanged):

- **TD Hedging Profile (classic)** — F14.04 / E29. For the snapshot the panel shows (live chain, a chosen capture, or a replay's capture at or before its clock): hedge-change bars over S0 ± 5 % (41 points; buy right, sell left), background by class (amplifying / attenuating / neutral), neutral crossing(s) marked, last price line. Header: "estimated, assumed +call/−put dealer position, as of hh:mm EDT/EST", class at spot, dealer delta and gamma, the +0.25 % step's hedge change, model, carry, band, crossings, contracts used and left out (no IV / no OI / at or after expiry). Units: shares (Schwab stock/ETF chains), futures (options on the future: `cme`, `schwab-fop`); an ETF chain on NQ/ES also shows futures = shares ÷ (ratio × point value).
- **TD GEX Heatmap (classic)** — E28. 5-minute buckets × strikes of classic net GEX (`computeGex`, $ per 1.00 move) from TradeDesk's own Schwab captures; each bucket uses its last capture; empty buckets blank; current bucket dashed (provisional); NQ/ES strikes projected with each capture's recorded ratio; hover shows strike, value, capture time and the OI-is-previous-close note. Shown from the first captured bucket of the day.

## Changes

| File | Change |
|---|---|
| `src/core/hedging.mjs` (new) | `hedgingProfile` (D, G, H, hedge change, class, band, crossings by bisection, futures conversion), `bsDelta`, `black76Delta`, double-precision `normCdfHi` (Hart/West), `hedgingInputs` (exclusion counts), `snapshotAt` (no hindsight), `hedgingCaption` (DST-exact New York time). Version `td_hedging_profile_classic_v1`. |
| `src/core/gex-heatmap.mjs` (new) | `heatmapBuckets` (half-open buckets, last capture ≤ cap, final/provisional), `captureTiles` (capture's own `selectChain` → `computeGex` net per strike, projected), `heatScale`. Version `td_gex_heatmap_classic_v1`. |
| `src/core/gex.mjs` | Capture fields (additive): `chainContracts` and `PACK_FIELDS` gain `delta`, `bid`, `ask`, `lastPrice`. Field-listed, so 8a captures still unpack. |
| `server/desk/gex.mjs` | `GexService.heatmapFor` (reads the 8a `ChainStore`, caps a replayed market at its replay clock, per-capture ratio, tile cache), `replayCap` (replay as-of = min(replay clock, last trade); `chainFor` now uses it — never later than before), `heatmapSelection` (input sanitising), `ChainStore.ratiosOf`. |
| `server/desk/service.mjs` | One request case `gex-heatmap` next to `gex-chain` (not the history path). |
| `src/desk/panels/gamma-panel.ts` | Canvas view selector, hedging and heatmap rendering, inspection hooks `data-hedging` / `data-heatmap`. |
| `tests/own-studies-step11c.test.mjs` (new) | 11 tests (below). Existing tests unchanged. |
| `docs/OPTIONS.md` | §9 last line, new §17. |

Not touched: `schwab.mjs`, `market.mjs`, the service history path, replay engine, `dom-panel.ts`, `tape-panel.ts`, `PROJECT.md`, `chart.ts`, `study-defs.ts`.

## Checks actually run

- `npm run typecheck` — clean. `npm run build` — succeeds (existing chunk-size warning only).
- `npm test` — 837 tests, 825 pass, 12 fail: exactly the known guarded-environment set (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).
- New tests (expected values from the definitions, re-derived independently in Python with `math.erfc`):
  - E29 example: Δc 0.511436, Δp −0.177940, Γc 0.069548, Γp 0.045433 (1e-6); D(100) 86,731.6, G(100) −2,131.8 → amplifying; D(101) 85,286.0; hedge change +1,445.6 shares (0.1); no-IV contract excluded and counted.
  - Band 480.380823 (5 % of |G(95)| 9,607.6), classes at 101.25 / 101.5 / 102.25 / 102.5, crossing 101.728484; futures conversion 1.741753 NQ (ratio 41.5, $20).
  - Real path: Schwab payload → `normaliseChain` → capture pack/unpack → `selectChain` (T = 30/365 from the PM expiry) → same values; 8a-format capture still reads.
  - Black-76: ATM Δ 0.511436, D = 51.143575 futures (u = 50).
  - Edges: expired at 16:00 New York (excluded, counted), DST (T = 97 h, Δ 0.5041979; 96 h would give 0.5041762), EDT/EST captions, missing IV/OI/time → unavailable with nulls, no hindsight.
  - E28 example: 09:31 and 09:34 → 09:34 used; tile −141,750,000 (to 1e-6: the product is not exact in binary floating point); 09:35–09:40 blank; capture exactly at a bucket end → next bucket; scale over visible tiles only.
  - DST buckets through the repeated 01:00 hour (24 distinct, aligned :00/:05); server path (blank, partial, futures ratio per capture and missing-ratio flag, unreadable capture reported, non-Schwab market); expiry roll (0DTE → next expiry after 16:00).
  - C5: replayed market at 3 clock positions (one inside a provisional bucket) equals a run on captures truncated at C; the server caps a request asking past the clock; hedging snapshot = capture ≤ C; cached = fresh service.
  - With the core/server changes reverted, the new test file fails.
- Container browser check (isolated runtime, simulator ESZ6, seeded synthetic SPY captures — not acceptance): both views render, no page errors; hedging on the `cme` simulator chain (Black-76, futures units, crossing marked); heatmap shows 5 filled buckets, blanks and the dashed provisional bucket.

## Limits

- **Capture store path:** DEFINITIONS names `runtime/live-store/<date>/schwab/chains/<SYMBOL>.ndjson.gz`; this batch reuses the step-8a store (`runtime/options-chains/<SYMBOL>/<date>/<capturedAt>.json.gz`, same 30-day retention) instead of writing a second copy. The definition text should be aligned at merge (DEFINITIONS not edited here).
- **Not captured:** contract mark and Schwab's chain quote time — the chain read path (`schwab.mjs`, another session's lane) does not read them. The as-of time stays TradeDesk's receipt time (OPTIONS §2). Futures-option chains (`cme`, `schwab-fop`) are still not captured, so the heatmap covers Schwab ETF/stock chains only.
- **Price-pane side column** for the hedging profile and a chart overlay for the heatmap are not built: both need `chart.ts` (outside this lane; 11b works in the chart). Both are drawn in the gamma panel, which the definitions allow. No option lower pane was added.
- Expiry time uses the desk's Schwab rule (OPTIONS §3: PM 16:00 New York = 15:00 Chicago, AM 09:30), not Rithmic's `parseExpiry`; same instant for PM futures options.
- Hedging uses each contract's IV with BS/Black-76 deltas, not Schwab's provider delta (stored now for later comparison).
- Heatmap range is one New York day by default (≤ 3 days on request); a replay of a day before captures existed shows "no chain captured".

## Desk checklist (Claude; ≤ 10 items)

1. Live ES chart with Schwab connected: gamma panel → Canvas view *TD Hedging Profile*; header shows "as of hh:mm EDT", class at spot, hedge change in shares and NQ/ES futures; bars and a neutral line render.
2. Same, source *Schwab futures options*: units say futures; no futures conversion line; delayed badge still shown.
3. Switch the as-of selector to an earlier capture: the hedging header time changes to that capture's time.
4. Canvas view *TD GEX Heatmap* on ES during the session: buckets fill every 5 minutes; the newest is dashed until its end; hover shows strike → ES price, value and capture time.
5. A minute with no chain fetch (close the gamma view for > 5 min, reopen): that bucket stays blank, not carried forward.
6. 2026-10-12 replay of ES: heatmap says no captures (captures began with step 8a) or shows only captures ≤ the replay clock; seek back/forward changes the last bucket accordingly.
7. A replay of a day with captures (after step 8a was installed): paused at C, no bucket shows a capture later than C; hedging snapshot time ≤ C.
8. Check `runtime/options-chains/SPY/<today>/` captures now carry `delta`, `bid`, `ask`, `lastPrice` in `fields`.
9. Desk log: no new errors with the gamma panel on each view for 10 minutes.
