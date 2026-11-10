# Gamma levels anchor to the price the options were quoted against — `fix/weekend-anchor`, October 31, 2026

Kevin's decision (Saturday evening, after the [labels audit](2026-10-31-fix-gamma-panel-labels.md)): "Yes, build it" to Claude's recommendation that a weekend or after-hours gamma view be computed at the stock price from the same moment as the option quotes, not at Schwab's later print. Recorded in [DECISIONS](../../DECISIONS.md#oct31-weekend-anchor); rule in [docs/OPTIONS.md §7](../OPTIONS.md).

## 1. The rule

Schwab's chain carries two stock prices: its own underlying price (the latest print, after hours included; `underlyingPrice`) and the underlying's last (`underlying.last`). While the market is open they agree. On Saturday October 31 the SPCX chain had 136.05 (quote time Friday 18:59:55 CT) against 134.72, with the newest of the 1,314 contract quotes at Friday 15:00:06 CT: options stop at 15:00 CT, the stock trades to 19:00 CT.

`anchorChain(chain)` in `src/core/gex.mjs`: when the newest contract quote time is more than 15 minutes (`ANCHOR_STALE_MS`) older than the underlying's quote time and the last is a different positive price, `spot` becomes the last and `anchor.switched` is true; otherwise `spot` is unchanged. `anchor.underlyingPrice` always keeps Schwab's own price. Idempotent; chains without a last (cme, schwab-fop, older captures) are never switched. Applied once at every chain boundary: the live Schwab fetch (`server/desk/gex.mjs`, before `selectNear` and the result; the capture is packed with Schwab's own price so stored data is unchanged), the chart-level analytics and series (`analyticsFor`, `analyticsInTurns`), the series seeding from stored captures, the heatmap tiles (`captureTiles`), the expected-move calibration loader and the panel (`loadChain`). `ChainStore.load` hands back the chain as stored (Schwab's own price, no anchor): `chainFor` re-packs it for the panel, which anchors on unpack and so keeps both prices — an anchored load re-packed there lost Schwab's price (Codex finding on the first commit, fixed with a store round-trip test). The Schwab result carries `spotBasis` and `anchor`; the TraderBot snapshot's gex section carries `spotBasis` through `boundedLabel`.

## 2. What it does to the October 31 SPCX chain (recomputed from the stored capture, read-only)

| | Schwab's price (before) | Anchored at the last (after) |
|---|---|---|
| S | 136.05 | 134.72 |
| Put support / call resistance / peak | 135 / 150 / 140 | 135 / 150 / 140 (unchanged) |
| Call / put concentrations | 150, 147, 145 / 140, 135, 137 | unchanged |
| Zero gamma (spot-repriced, 40 strikes) | 142.45 | 142.72 |
| Regime at spot | negative, −8.49M $/1 % | negative, −8.81M $/1 % |
| Expected move daily (1σ) | ±4.37 → 131.68–140.42 | ±4.28 → 130.44–139.00 |

Strike levels do not move. The expected-move bands move with the anchor (about $1.30 lower, as the outside audit said). Zero gamma moved up by 0.27, not down: it is the root of the repriced curve, whose contracts come from the nearest-40-strike window around S, and the window shifts by a strike when S moves; the audit's "138.5–140" came from a chain missing gamma on in-the-money puts, not from the anchor.

## 3. Panel

The chain line reads, when switched: "spot 134.72 (underlying last; options quoted to Oct 30, 16:00:06 EDT) · Schwab underlying price 136.05 (Oct 30, 19:59:55 EDT, 240 min later: shown, not used)", with a hover that states the rule. When not switched and the two prices differ (a quote lag under 15 minutes): the labels PR's line, "spot X (Schwab underlying price) · underlying last Y · option quotes to T". Otherwise "spot X" alone. The hedging view's "At spot" and the profile's spot marker follow the anchor.

**Independent review of the first commit (98d3aa1)** found, beyond the Codex item above: the chart's hedging column (`chartHedging`, `src/desk/chart/options-chart.ts`) and the chart panel's chain fetch unpacked the chain without anchoring, so a Saturday hedging column would have sat at 136.05 while the heat overlay, the server levels and the gamma panel sat at 134.72 — both now anchor; the acceptance check PL-ASOF (`scripts/acceptance/checks/platform.mjs`) expected the file's own spot on the AS-OF line — it now derives the anchored spot from the file with its own copy of the rule (`anchorSpotOf`), independent of the desk's code; and the §7 sentence about the ETF → futures ratio was wrong (`GexService.projection` uses the live futures / ETF relation; the chain's last only as a fallback) — corrected. The 15:00–15:15 CT window (SPY/QQQ options quote to 15:15 CT; the rule switches 15 minutes after the newest option quote) means the levels step to the last at about 15:15 CT on a weekday, as the rule says.

**Merged and installed.** PR #126 merged as 54a87614dbedd65c55b17d6ee6a27e175b3436ce, pinned to the reviewed head 41fac8d (local gate PASS on 9f0cd96 and 41fac8d: 1,647 cases, known 9, unexpected 0; the first head 98d3aa1 failed the chain-pieces reference test, fixed in 9f0cd96; fresh independent review of 98d3aa1 — four findings, section above — and of the delta to 41fac8d, all resolved; one Codex P2 answered and resolved). Installed on the live desk at 17:36 CT on October 31 by the guarded script (`runtime\claude-evidence\deploy-main-20261031e`; stop → healthy about 10 s; hub 27996; three sources connected). Section 6 checked at 17:37 CT: items 1 and 2 as expected on SPCX (snapshot `spot` 134.72, `spotBasis` "underlying last 134.72 …", walls 135 / 150 unchanged, EM Day ±1σ 130.40–139.04) and the chain line on the SPY chain ("spot 755.72 (underlying last; options quoted to Oct 30, 16:15:00 EDT) · Schwab underlying price 757.12 (Oct 30, 20:00:00 EDT, 225 min later: shown, not used)"); item 3 waits for Monday.

## 4. Checks actually run

- `node --test`: `tests/options-step8b.test.mjs` (two new tests: the rule's switch / no-switch / threshold edge / no-last / raw-form cases and the basis through `boundedLabel`; the anchor flowing through `analyticsFor` (expected move and series at the last), `schwabResult` (`spot`, `anchor.switched`, `spotBasis`), `captureTiles` (tiles at the anchor, value equal to `computeGex` at the last) and the stored capture untouched), `tests/options-profiles.test.mjs`, `tests/desk-gex.test.mjs`, `tests/desk-snapshot-read-model.test.mjs`, `tests/desk-heatmap-step6c.test.mjs`, `tests/desk-em-calibration.test.mjs`: 70 pass. `tsc --noEmit` clean.
- Recomputation of the SPCX capture with the worktree's code (section 2).
- Local gate and independent review: on the PR.
- Not checked before merge: the panel in a browser; checked on the live desk after the install (section 6).

## 5. Limits

- Schwab does not document `underlying.last`; on October 31 it matched the regular-session close reported elsewhere. The rule uses it only when the option quotes demonstrably stopped before Schwab's price was set.
- The 15-minute threshold is TradeDesk's own choice: thin chains quote sparsely intraday (far strikes minutes apart), and the newest contract quote is what counts, so a 15-minute lag of the whole chain during the session would be a feed problem, not a weekend. Kevin may change it.
- Historical weekend captures re-anchor when read (heatmap, as-of views, calibration), so a weekend tile differs from what the desk showed at the time; stored data is unchanged.
- Expected-move calibration (`docs/DEFINITIONS.md#em-calibration`) now compares bands anchored at the last; earlier calibration rows were built at Schwab's price.

## 6. Desk checklist (after install)

1. Gamma panel on SPCX (Saturday): the chain line reads "spot 134.72 (underlying last; options quoted to Oct 30, 16:00:06 EDT) · Schwab underlying price 136.05 (Oct 30, 19:59:55 EDT, 240 min later: shown, not used)"; the levels list's EM Day rows sit about $1.30 lower than before; put support 135 / call resistance 150 unchanged.
2. The snapshot endpoint for SPCX carries `spot` 134.72 and `spotBasis` beginning "underlying last 134.72".
3. Monday during the session: the chain line shows "spot X" alone (option quotes within 15 minutes of the underlying's), and `spotBasis` reads "Schwab underlying price".
