# Scanner and correlation viewer rules (desk)

TradeDesk's own rules for the desk's Scanner and Correlation panels (`src/desk/panels/scanner-panels.ts`, pure logic in
`src/desk/scanner-filter.ts` and `src/core/correlation.mjs`). PROJECT rows "Scanner" and "Correlation viewer". Written
before the code of `feat/residuals-platform2` (October 22, 2026). Analysis only; nothing here places orders.

<a id="universe"></a>
## 1. Scanner universe (what rows are candidates)

Saved with the panel as `universe` (an older saved scanner without it reads as `desk`, its earlier behaviour).

| Universe | Rows |
|---|---|
| `desk` (default) | every market the desk has open, except replay markets (the earlier scanner). |
| `list` | only the instruments in the panel's own list (`list`: market ids, at most 60). The scanner watches each listed instrument itself, so it is opened on the desk if it is not yet, and releases it when removed or the panel closes. Ids are entered as `source\|EXCHANGE:SYMBOL` or chosen with "+ Instrument"; Schwab movers can be copied into the list ("Scan these"). |
| `replay` | markets of open replays only. |

A listed instrument the desk has not reported yet shows as a row "waiting for data" (all metrics "—"), so a list never
silently drops a name.

<a id="filters"></a>
## 2. Scanner filters (which candidates are shown)

All filters are saved with the panel and combine with AND, after the symbol text filter (unchanged).

- **Metric conditions** (`conditions`, up to 8): `{ key, min, max }` on a numeric column — Chg %, Range (ticks), Volume, Δ,
  Δ %, 5m vol, 5m Δ, vs VWAP (ticks), ICE, SWP, ABS, Expires (days). A row passes when its value is known and
  `min ≤ value ≤ max` (an empty bound is not checked). **A row whose value is unknown ("—") fails a condition on that
  metric** — it is never treated as 0.
- **Sources** (`sources`): any of `rithmic`, `schwab`, `sim`; empty = all.
- **Required data** (`needs`): capability letters of the Data column (T trades, S side, Q quotes, D depth, M MBO,
  H history, G Greeks/OI). A row passes only when each required letter is shown in upper case (available). Lower case
  (depends on entitlement or route) and "·" (missing) fail.
- **Quality** (`quality`): `any`; `priced` (a last price is known); `trading` (priced and session volume > 0);
  `realtime` (as `priced`, and not marked DLY delayed by Schwab).

Hand-worked example (tests/desk-residuals-panels.test.mjs): ESZ6 last 26000 / open 25900 ticks → Chg % =
100/25900 = 0.3861 %; AAPL 25000 / 24900 → 0.4016 %; NQZ6 with no last → Chg unknown. Condition Chg % min 0.39 → AAPL only
(ES 0.3861 < 0.39; NQ unknown fails). Volume min 2000 → AAPL (5000; ES 1000). Sources = rithmic → ESZ6 and NQZ6. Needs D
→ ESZ6 only (TSQD·Hg); AAPL (··Q··HG) has no D.

<a id="correlation"></a>
## 3. Correlation viewer

Saved with the panel: `bucket` (interval, seconds), `windowMode`, `window` (seconds) or `samples` (N), `returns`,
`missing`. Older saved panels without the new keys read as: window by time, log returns, forward-fill — exactly the earlier
calculation.

- **Sampling.** Interval I ∈ {10 s, 30 s, 1 min, 5 min, 15 min}. Each instrument's sample in an interval is the price of
  its last trade in that interval (cancelled trades never set a price). An interval without a trade has no sample, except
  under forward-fill.
- **Window.** By time: the n = ⌊T / I⌋ intervals ending at the newest trade of the shown instruments (as before). By
  samples: the last N + 1 intervals, i.e. N returns.
- **Returns.** `log` ln(pₜ / pₜ₋₁) (default) or `simple` pₜ / pₜ₋₁ − 1, between consecutive intervals.
- **Missing data.**
  - `ffill` (forward-fill, default): an interval without a trade carries the instrument's last price before it (also from
    before the window); a carried interval's return is 0. No price before the first trade: no sample.
  - `pairwise`: no carrying. A return exists at interval t only when the instrument traded in both t and t − 1. Each pair
    uses the intervals where both have a return (different pairs may use different intervals).
  - `complete` (listwise): as pairwise, but only intervals where **every** shown instrument has a return, so every pair uses
    the same samples.
- **Result.** Pearson r over the samples used; "—" with fewer than 3 samples or zero variance. Every cell shows its sample
  count n, and the caption states the mode, interval and window.

**Hand-worked example** (simple returns, 7 intervals; "—" = no trade in that interval):

| Interval | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|---|
| A | 100 | 110 | — | 121 | 121 | 108.9 | 119.79 |
| B | 200 | 220 | 220 | 242 | 266.2 | 239.58 | 263.538 |
| C | — | 10 | 11 | 9.9 | 10.89 | 9.801 | 10.7811 |

- Forward-fill: A returns (1–6) .1, 0, .1, 0, −.1, .1 (interval 2 carries 110); B .1, 0, .1, .1, −.1, .1. Means .0333 / .05;
  Σ dA·dB = .03, Σ dA² = .03333, Σ dB² = .035 → **r(A,B) = .03 / √(.03333 × .035) = 0.878310**, n = 6.
- Pairwise: A has returns only at 1, 4, 5, 6 (2 and 3 need interval 2) = .1, 0, −.1, .1; B there .1, .1, −.1, .1. Means
  .025 / .05; Σ dA·dB = .025, Σ dA² = .0275, Σ dB² = .03 → **r(A,B) = 0.870388**, n = 4.
- Complete (A, B, C): C has no return at 1 (no trade at 0), so the common intervals are 4, 5, 6: A 0, −.1, .1; B .1, −.1, .1
  → Σ dA·dB = .02, Σ dA² = .02, Σ dB² = .026667 → **r(A,B) = √3/2 = 0.866025**, n = 3; r(B,C) = 1.000000 (C .1, −.1, .1).
- Window by samples N = 3 (forward-fill): the last 4 intervals (3–6): A .0, −.1, .1 → same as the complete case for A,B
  → 0.866025, n = 3.

<a id="prep"></a>
## 4. Manual prep and session review (Prep and Review panels)

Reused from the earlier offline prep flow (`engine/prep.py`, `scripts/local_brief.py`): levels only from a **completed**
session, coverage stated, an immutable prep the review refers to, and no macro facts or news (the desk has no cited source
for them, so none are offered). Not reused: the Python packet files under `runtime/briefs`, the cash-reference RTH calendar
(the desk's session functions and calendar are used instead) and the ETF/futures projection inputs.

**Prep (`src/core/prep.mjs`, panel `prep`).**
- Instrument: the panel's own market (link group / symbol button). Session: the desk's session functions
  (`sessionStart`, `tradingDate`, `rthWindow`; calendar-aware), mode `eth` (whole session) or `rth` (regular hours only).
- **Prior session levels** = the most recent session that is completed — a later session has started by the data clock
  (live: now; replay: the replay clock) — computed from the market's tape on the desk: open (first trade), high, low,
  close (last trade), volume, trades, and POC / VAH / VAL from the desk's one profile definition (`finishProfile`, 70 %).
  Cancelled trades are left out. In `rth` mode only trades inside that date's RTH window count.
- Coverage: when the first trade is more than 60 s after the session (or RTH) open, the levels are labelled
  **partial (data starts hh:mm, n min after the open)**. No completed session in the loaded data: "unavailable: no completed
  session loaded" — nothing is drawn or guessed. A simulated market's levels are labelled SIMULATED.
- The plan: bias (long / short / neutral / none), key levels the user types (price + label), and free notes. Saved in this
  browser (`localStorage` key `tradedesk.desk.prep.v1`, at most 200 preps, oldest dropped; Export JSON). Each save is a new
  version with its time; earlier versions are kept, never rewritten.
- Example (tests): ES session 1 trades 5 @5000, 3 @5002, 4 @5001, 2 @4999 (ticks) then a session-2 trade → session 1 is
  completed: open 5000, high 5002, low 4999, close 4999, volume 14; POC 5000 (5 lots); value area 70 % of 14 = 9.8:
  start 5000 (5), up pair 5001+5002 = 7 vs down pair 4999+4998 = 2 → VAH 5002, inside 12 ≥ 9.8 → VAL 5000.

**Review (`src/core/prep.mjs` reviewSession, panel `review`).**
- The reviewed session (trading date + instrument) is completed as above. The prep used is its **latest version saved before
  that session opened**; when there is only a later one, it is used and labelled "written after the open".
- Trades: the journal's round trips (`journal-get`, the desk's journal; read only) for that symbol whose entry is inside the
  session; per trade a **Replay** button opens the recording through the journal's own replay link (`replayLink`,
  `replay-open`, 2 minutes before entry); "Replay session" opens the whole session the same way. Totals per currency
  (net when every commission is known, else gross, stated).
- Plan vs outcome, from the session's own tape: the session's open location against the prior session (above / below the
  prior high or low, above / below / inside the prior value area), each prep level and key level touched or not (a trade
  at that tick in the reviewed session) with the first touch time, and the session's high / low / close. The review note is
  free text saved with the review (same browser store, `reviews`).
- Nothing is sent anywhere; no new server route.
