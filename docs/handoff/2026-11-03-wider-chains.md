# November 3, 2026 — Wider option chains in the gamma panel (`feat/wider-chains`)

Step 3 of 4 of the remaining Schwab work. Measurements: [samples](2026-11-03-schwab-samples.md).

## What you see

**Gamma panel, new "Chain" choice:** the standard 80 strikes over 45 days, 80 strikes over 120 days, 80 strikes over 400 days, or all strikes over 45 days.

A wider choice fills this panel's own profile, activity levels, coverage, zero gamma, envelopes, expected move and hedging view. A line says so. The heatmap view keeps the standard chain, since it draws the standard captures. With a longer chain, the panel's "DTE 0–45", "DTE 8–45" and "All ≤ 45 days" read as the longer days, and the expiry list holds the farther dates. The choice is saved with the panel.

**Nothing else moves.** The GEX levels, the chart, alerts, the heatmap and the recorded chains keep the standard chain. The panel's level table is still the standard chain's. If you pick an expiry only the wider chain has, the chart reads nearest 2 for its hedging column and overlay. A wider chain is fetched at most every 5 minutes per symbol and size, and it is not recorded.

If Schwab refuses a size or has not answered 20 seconds after the request started, the panel says so and shows the standard chain. All strikes failed on `$SPX` and `$NDX` when tried. A far expiry you chose stays chosen while the wider chain is away, and comes back with it, including after the heatmap view. A wider chain is asked for only on a live market already on a Schwab chain with Schwab connected: never on a replay, where today's chain would be future data.

## What changed

- `server/desk/schwab.mjs`: `chainSized`.
- `server/desk/gex.mjs`: `CHAIN_SIZES`, `wideChain`, `chainFor`.
- `server/desk/service.mjs`, `src/desk/store.ts`: `gex-chain` takes a size, from a fixed list.
- `src/desk/panels/gamma-panel.ts`: the choice, the line and `viewSelection`. `selection()` stays standard, because the chart and the heatmap read it.

## Checks

The local gate and the review are reported on the PR. Tests cover the request Schwab gets, the 5-minute limit, a refusal falling back, a slow answer, no capture, series or standard chain being touched, and the real panel under the fake browser.

**Measured on real data, in market hours and after the close, November 3:**

| Symbol | 80 / 45 days (standard) | 80 / 120 days | 80 / 400 days | All / 45 days |
|---|---|---|---|---|
| SPY | 2,620 | 3,418 | 4,538 | 5,500 |
| QQQ | 2,620 | 3,260 | 4,220 | 5,208 |
| `$SPX` | 5,010 | 6,002 | 8,134 | failed, http-502 |
| `$NDX` | 4,566 | 5,266 | 6,172 | failed, http-502 |
| META | 1,692 | 2,012 | 2,812 | 3,416 |

Contracts per chain, each answered in 1 to 4.5 seconds. None read as cut short. The failures took about 11 seconds.

## Limits

- **The farther dates are not seen on the desk yet**, nor how the panel draws 8,134 contracts. The live check does that.
- **A wider chain is up to 5 minutes old**, while the levels above it follow the standard chain.
- Live option updates reach the standard chain only.
- **A wide selection is heavy.** "All" on 8,160 contracts took about 1.25 seconds to work out the envelopes and 0.47 for the hedging view, on synthetic data. The envelopes now run only when the chain or selection changes, including across the panel's repeated asks for the same held chain. The hedging view still reruns on every print, so with that view and "All" on a wide chain the desk window can lag.
- An all-strikes request is refused on indexes as measured; another day may differ. [Fix in a later PR](2026-11-05-schwab-all-strikes.md): calls and puts asked for separately.
- As-of views and replays use the recorded standard chains, and futures options have no wider size.

## Desk checklist

1. Gamma panel on SPY, 80 strikes over 400 days: the expiry list reaches into 2027, and the coverage counts the contracts.
2. On `$SPX`, all strikes: the panel says Schwab did not answer and shows the standard chain. This changes with the [later fix](2026-11-05-schwab-all-strikes.md).
3. Back to the standard size: the same numbers as before.
4. The chart's gamma levels do not change while the panel's choice changes.
5. Picking a date in 2027: the chart's options views stay filled.
6. "All" on SPY, on `$SPX` and on ES at 400 days: the window stays usable. SPY and ES matter more here, because their gamma results change far more often.
