# fix/platform-live-expected — PLL-WATCHLIST / PLL-SCANNER expected values and the PLL-ADD default (Wave 1, test system)

Harness and generated ACCEPTANCE wording only. No desk, engine, study or budget change, and no check removed or loosened beyond what the live window already allowed.

## Problem
The October 25 Globex run of `platform-live` failed PLL-WATCHLIST and PLL-SCANNER (`runtime\acceptance\2026-10-25\platform-live-182641\report.json`). Every failing row was a harness defect:

1. **Wrong decimals.** The expected price was formatted with the tick of the *open-chart store*, falling back to 0.25 when the market had no chart.
   - RTYZ6 / M2KZ6 (tick 0.1): shown `2790.8`, expected `2790.50` / `2790.90`.
   - 6E / 6B / 6A / 6C / 6J / 6S: shown `1.12270`, `0.0063955` …, expected `1.12`, `0.01` ….

   The desk was right in every case.
2. **The price race.** The last price was compared only at three cut points (−3 s, read, +3 s). NQZ6 showed `29184.00` and MNQZ6 `29184.75`: both traded inside the window, but at none of the three points.
3. **The volume race.** The rounded volume text was compared only at the same three points. ESZ6 in the scanner showed `23.5K` against an expected `23.6K`, with the volume moving through both inside the window.
4. **PLL-ADD default.** It was `COMEX:HGZ6`, which Kevin's Rithmic depth does not cover (CME only). The subscription was refused (error 13) and left the Rithmic source "degraded" until a desk restart (October 25).

## Changes
- **`liveTotals()`** also returns `lastPrices`: every last price the tape held at some moment of `[read − 3 s, read + 3 s]`. Same single pass, no extra memory. The minus / at / plus results are unchanged.
- **PLL-WATCHLIST:**
  - The tick comes from the hub's market summary (`status.markets[].tickSize`, the provider's reference tick), which every watched market has. With no valid tick the row fails rather than guessing.
  - Last price: `lastWithin()`, a shown price that traded inside the window.
  - Volume: `volumeWithin()`, a shown rounded volume between the window's ends (volume only grows).
  - The exact-volume check (the 1 Hz status figure inside the ± 3 s receive window) and the expiry / roll checks are unchanged.
- **PLL-SCANNER:** volume via `volumeWithin()`; sort order and expiry are unchanged.
- **PLL-ADD:** the default is `CME:NKDZ6` (CME Nikkei 225 in USD; passed on October 25 with 210 trades, book ready and DOM drawn). `--add-instrument` still overrides it. `matrix.mjs` was updated and `docs/ACCEPTANCE.md` regenerated (`npm run acceptance:matrix`, 220 rows): only the PLL-ADD wording changed.
- **Tests:**
  - **New: `tests/acceptance-platform-live-expected.test.mjs`.** Prices at the instrument tick, from the October 25 rows. `lastWithin` with the NQZ6 race case, plus the old cut-point fallback. `volumeWithin` with the ESZ6 case, the bounds and missing volumes.
  - **`tests/acceptance-live-memory.test.mjs`:**
    - The three comparisons with the frozen old `liveTotals` compare the unchanged fields.
    - `lastPrices` is checked **independently**: the frozen `tapeFrom` is replayed at the window's start and at every record inside it, at all 36+ random and edge cut-offs, including subscribe windows.

## Checks actually run (desk PC, separate worktree; no browser, no live run)
- `node --test tests/acceptance-platform-live-expected.test.mjs tests/acceptance-live-memory.test.mjs tests/acceptance-harness.test.mjs`: 24 / 24 pass.
- `node --check scripts/acceptance/checks/platform.mjs`: OK.
- **October 25 rows re-formatted with their real ticks:** all 8 decimal mismatches now equal what the desk showed. The 2 NQ / MNQ rows are the price race, which `lastWithin` covers.
- **A defect the tests caught before commit:** a lost escape had turned the volume parser's `\d` into `d`; the new test failed and it was fixed.

## Limits
- Not run live. The next platform-live run (market hours) is the real check.
- Exactness is unchanged: a shown value must equal one the recording actually held inside the same ± 3 s receive window as before.
- The work was saved locally right after the October 26 power cut and checked again before this commit.
