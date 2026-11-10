# Gamma panel: every level label says its rule and its selection — `fix/gamma-panel-labels`, October 31, 2026

Kevin asked an outside bot (Grok, from a Public.com chain) to audit the SPCX gamma panel on Saturday October 31 and brought its four findings here. All four were checked against the desk's own stored chain capture (`runtime/options-chains/SPCX/2026-10-31/1793482753424.json.gz`, captured 16:39 CT, Schwab underlying price 136.05, 1,314 contracts) with the same shared code the panel runs (`src/core/gex.mjs`). Every number on the panel reproduced exactly. Three findings were two different definitions shown without saying so; one was a real observation about the spot price after hours. Kevin's decision: build the labels and install (Saturday evening, "lets go ahead and build it and install it").

## 1. What the audit found, and what the desk actually does

| Grok's point | What the desk does | Verdict |
|---|---|---|
| Zero gamma shows 142.45 in the levels list and 141.97 lower down | Same calculation (spot-repriced root, docs/OPTIONS.md §11) on two selections: the chart levels use the server's default **nearest 2 expiries × 40 strikes** (160 contracts → 142.4507); the panel's bottom section uses the panel's own selection, set to **80 strikes** (266 contracts → 141.9659) | Two selections, one rule. Labels now say which |
| Spot 136.05 is the after-hours print; the options imply about 134.72 | Schwab's chain carries `underlyingPrice` 136.05 and `underlying.last` 134.72; the underlying's own quote time is Friday 18:59:55 CT while the newest of the 1,314 contract quote times is Friday 15:00:06 CT. Options stop at 15:00 CT, the stock trades to 19:00 CT. The desk uses Schwab's underlying price for every level by rule (§7, §13) and labelled it "spot 136.05" | Real observation. The chain line now shows the underlying last and the option quote time beside spot when they differ. Which price should anchor a weekend view is Kevin's trading call; no calculation changed |
| Expected move ±4.37 "is the straddle, not the IV formula" | Move = spot × ATM IV × √(1/252) = 136.05 × 0.5100 × 0.0630 = 4.371 (§13); the Nov 2 136 call and put both carry IV 0.51001. The Nov 2 136 straddle's mids sum to 4.36: a coincidence within a penny. Grok's 4.62 comes from Public's higher IV | Formula, not straddle. The row label now states the formula; the basis column already named the IV, expiry and strike |
| Call Concentration (150, 147, 145) matches neither Call GEX (145 first) nor open interest (157.5 most) | Concentration = TTD-V2 chart levels ranked by **net** exposure per strike (calls − puts; `top(net, +1)`); Call GEX = call side alone. At 145: calls 109.4M, puts 76.2M, net 33.2M (#3); at 150: 68.0M / 22.7M, net 45.3M (#1). 157.5 has 5,679 calls but is far from spot, so its gamma is tiny. Put Concentration matches Put GEX only because puts dwarf calls at 140/135/137 | Two rankings, both by rule. Labels now say "(net)" and "(call side)"; "Total" says "(call + put, gross)" |

Grok's own zero gamma (138.5–140) came from a chain that reports zero gamma on 23 in-the-money puts (Grok's words); the desk models them. The levels both tools agree on, 135 below and 140 above, are the ones to use.

## 2. Changes

- `src/core/gex.mjs`: `describeSelection(sel)` (the words for a selection: "nearest 2 expiries × 40 strikes", "0DTE × all strikes · DTE 0–1", …), shared by server and panel; `optionAnalytics(…, { selection })` puts those words on the zero-gamma level label; `gexLevels` concentration labels read "Call/Put Concentration #n (net)" (0DTE too); `activityLevels` labels read "Call GEX #n (call side)", "Put GEX #n (put side)", "Total GEX #n (call + put, gross)" (`ACTIVITY_BASIS`).
- `server/desk/gex.mjs`: the chart-level analytics (`analyticsFor`, `analyticsInTurns`) pass `describeSelection()` for the default selection.
- `src/desk/panels/gamma-panel.ts`: the chain line adds "(Schwab underlying price) · underlying last X · option quotes to <time>" when Schwab's last differs from spot, with a hover explanation; the time is the newest contract quote time, not the chain's `quoteTime` (that is the underlying's own quote time when Schwab sends it, 18:59:55 CT on October 30, and would have made the option quotes look current — Codex review finding on the first commit, fixed); the bottom zero-gamma row names the panel's selection; the expected-move rows name the formula; the footer explains net vs one-side vs gross and the server's default selection.
- `docs/OPTIONS.md` §8: the label rules. Tests: `tests/options-step8b.test.mjs` (new: selection words, the labelled zero-gamma level, a hand-built chain where strike 145 is Call GEX #1 and Concentration #3), `tests/options-profiles.test.mjs` (activity label).

No calculation changed. Level kinds (`gzero`, `call_conc_n`, `act_call_n`, …) are unchanged, so chart settings, presets, alerts and the snapshot read model are unaffected; only the `label` strings differ. Chart level labels are drawn as given, so the chart's zero-gamma and concentration labels get longer by the selection words / "(net)".

**Merged and installed.** PR #124 merged as 48ea79e310d706aac2af48007acbd975ad36e4ac, pinned to the reviewed head 1024452 (local gate PASS on fd16433, 56f696e and 1024452: 1,645 cases, known 9, unexpected 0; fresh independent review of fd16433 — the chain line's time was the underlying's quote time, the hover claimed an undocumented cause, the snapshot label filter lacked ± and ≤, chart chips get longer — and of the delta, all resolved; one Codex P2 answered and resolved). Installed on the live desk at 17:02 CT on October 31 by the guarded script (`runtime\claude-evidence\deploy-main-20261031d`, derived from the 12:40 one; stop → healthy about 9 s; hub 22948; three sources connected). Section 5 checked in the built-in browser at 17:04 CT: items 1–3 as expected (the Schwab line on the SPY chain: "spot 757.12 (Schwab underlying price) · underlying last 755.72 · option quotes to Oct 30, 16:15:00 EDT").

## 3. Checks actually run

- Focused: `node --test` on `tests/options-step8b.test.mjs` (20 pass, the new test included), `tests/options-profiles.test.mjs` (11), `tests/desk-gex.test.mjs` (6), `tests/desk-snapshot-read-model.test.mjs` (11); `tsc --noEmit` clean.
- Independent recomputation of the SPCX panel from the stored capture (section 1), read-only, before any change.
- Local gate and independent review: recorded on the PR.
- Not checked before merge: the panel in a browser (the live desk runs `main`; the labels are plain strings). Checked after the install on the live desk (section 5).

## 4. Limits

- Schwab does not document what `underlying.last` is relative to `underlyingPrice`; the panel labels it "underlying last" and says only that the two differ. On October 31 the value (134.72) matched the regular-session close that Grok reported from Public.com (not verified by TradeDesk).
- Nothing decides which price should anchor a weekend view; both are shown. Kevin watches a few weekends and decides.

## 5. Desk checklist (after install)

1. Gamma panel on SPCX: the levels list reads "Zero Gamma (spot-repriced; nearest 2 expiries × 40 strikes)" and "Call Concentration #1 (net)"; the activity rows read "Call GEX #1 (call side)" / "Total GEX #1 (call + put, gross)".
2. The bottom section's zero-gamma row names the panel's selection (80 strikes while the dropdown says 80).
3. The chain line shows "spot 136.05 (Schwab underlying price) · underlying last 134.72 · option quotes to Oct 30, 16:00:06 EDT" (or the current values) while they differ; on a trading day with both current it shows spot alone.
