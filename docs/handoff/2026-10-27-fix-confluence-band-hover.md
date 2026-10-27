# fix/confluence-band-hover — the Confluence band under the pointer names its members in the hover (Wave 1, desk)

Desk chart hover text only (`src/desk/chart/chart.ts`), one DEFINITIONS sentence and one test. No study output, value, version, engine, budget or harness change. Risk class: low (drawing / hover text).

## Problem (looks round 8 review, October 25; STATUS Wave 1 "Confluence hover member list — verify, then fix the desk or the harness")
DEFINITIONS says of the Confluence Identifier: "hover lists members". The round-8 harness read the hover at the band's price on the newest bar and got the bar's own row tooltip (`7676.50 Bid 84 × Ask 71 Δ -13 · Vol 155`) on two charts and nothing on the third, so no hover screenshot was taken on either day and the reviewer could not judge it.

**Verified in the code: a desk defect, not a harness one.** PR #81 (round 7) put the members into the bar details (`inspect` → `confluenceBandsAt`) and the Inspector. But the bar details appear only with the chart option "Bar details on hover" (`hoverDetail`, off by default) **and** only where no other hover text is shown (docs/CHART.md). On a candle chart the pointer inside a bar's own price range (low − 1 … high + 1) always gets the footprint-row tooltip (Bid × Ask), and a band usually lies inside that range; outside it, with the option off, nothing is shown. So hovering a drawn band never named its members.

## Change
- `Chart.confluenceBandLines(i, tick)`: the Confluence Identifier band(s) drawn at bar `i` whose price range holds `tick`, as hover lines — `<b>Confluence ×2 IB H, VWAP (provisional)</b> · members IB H 7675.00, VWAP 7675.75` (the instance's name when renamed; members by price from the existing `confluenceBandsAt`, prices formatted at the instrument's tick). Study output untouched.
- Hover: those lines come **first** in the footprint-row tooltip when the pointer is inside the bar's range, and **alone** when the pointer is on the band beside the bar's range. Nothing else changes: no band → the row tooltip exactly as before; off a bar and off a band → nothing. The bar details on hover and the Inspector still list the members.
- `docs/DEFINITIONS.md` Confluence Identifier "Drawn": the rule stated.
- `tests/desk-look-defects.test.mjs`, new "round 8 #1" test (hand-worked values): over bar 1 at the band's top the band line then the row (`Bid 0 × Ask 10`, `Δ +10 · Vol 10`); over bar 0 an empty row after the band; two ticks under the band nothing; a renamed instance names itself; with a third bar at 30720 (IB L, dev POC, VWAP 30705.806 → score 3, provisional; the band 30705–30705.81 beside that bar's range 30719–30721) the band alone, and one tick over it nothing.
- The harness needs no change: its hover read (`CONFLUENCE_HOVER` matches `VWAP`, `IB H`, `×2`) now finds the band text and takes the `…-hover.png` screenshot it already provides for.

## Checks actually run (desk PC, separate worktree; no desk, browser or live run)
- `node --test tests/desk-look-defects.test.mjs tests/desk-chart-residuals.test.mjs tests/desk-chart-step4-inspect.test.mjs tests/desk-footprint-step3.test.mjs`: **85 / 85 pass** (the footprint-row and bar-detail tooltips unchanged).
- `npm run typecheck` clean; `npm run build` built.
- Two expectations of my own test were wrong before commit (the label's tie order between two members at one price is the study's, and a lost regex escape); the code was right. Full `npm test` on CI.

## Limits
- Not seen on the desk. The next looks run of the confluence look (both replay days) produces the hover screenshot for an independent review; that review settles the round-8 open item 1.
- Installed with the next desk install (UI rebuild at start).
