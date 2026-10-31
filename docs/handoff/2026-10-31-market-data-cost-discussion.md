# Market-data connections and what they cost — Kevin's concerns, October 31, 2026 (discussion and research level; no decision)

Kevin, Saturday evening October 31, after the Alpaca feed and the Schwab book merge were installed: "I just want to get the best bang for my buck." Two concerns, captured here with what the project already knows, what it does not, and the options side by side. Nothing here is a decision; spending is Kevin's.

## 1. Kevin's two concerns, in his words (paraphrased)

1. **Rithmic data only arrives while the desk is running.** The Phidias connection is a data-only Rithmic login: cheap, but if the desk stops for any reason there is nothing recording. Kevin's understanding is that a Rithmic broker account (Optimus was named) "provides historic data regardless", at a cost of a funded account plus about $25 a month for the Rithmic platform plus about $45 a month for the four-exchange data bundle — about $70 a month — which may be worth it later for fully correct backtesting.
2. **If the broker route is taken, the connections alone reach about $170 a month** ($70 Rithmic plus $99 Alpaca). At that level, would Databento at about $199 give the same thing? And Databento does not provide the Rithmic feed — would that matter?

## 2. What the project already knows (facts on file)

**Gaps and back-fill.**
- The desk asks Rithmic for trade history on every subscribe and reconnect and merges it into the tape (`docs/LIVE_PROTOCOL.md`, the `HTO` / `HTE` window per request). A restart inside a session is filled this way: the October 30 install back-filled 282,803 history rows for ES (`docs/handoff/2026-10-29-traderbot-snapshot.md`, the live-desk check); the October 26 crash lost 22–31 s per instrument of live lines "then every print back-filled as history" (STATUS, October 26/27).
- The October 27 power outage (19:02–20:13 CT, about 72 minutes) is recorded in STATUS as **not recorded** for every CME future, although the recovery start at 20:13:51 CT asked for history. The code settles two of the possible causes: on a fresh subscribe the desk asks Rithmic for trades **from the session start** (`server/desk/service.mjs` ~629, the 17:00 CT open that day), and on a reconnect or gap from the last tape time; every subscribe opens a history window. So the desk did ask for 17:00–20:13. **Answered on October 31 from the recordings (read-only, nothing on the desk touched):** the gap's trades are in the recordings as history. The recovery start's request at 20:13:55 CT asked from the 17:00 CT open and Rithmic answered the whole session in 2.6 seconds; the rows carry the history marker, not the live one, which is why STATUS counted the stretch as "not recorded". Per instrument (`runtime\live-store\2026-10-28\rithmic\<symbol>\01.ndjson.gz`, the rows between the `HTO` and `HTE` markers, by their source time):

| Instrument | History rows returned | 17:00–19:02 CT (before the outage) | Live rows the desk had recorded itself for the same stretch | **19:02–20:13 CT (inside the outage)** |
|---|---|---|---|---|
| ESZ6 | 25,569 | 11,441 | 11,441 | **14,121** |
| NQZ6 | 21,427 | 11,143 | 11,143 | **10,274** |
| 6EZ6 | 3,972 | 1,175 | 1,175 | **2,796** |
| MNQZ6 | 169,529 | 80,028 | 80,079 | **89,388** |

The before-outage counts match the live recording to the row for three of the four (MNQZ6 differs by 51 rows out of 80,000; worth a look, not a concern), which says Rithmic's history is the same trade stream. So for trades, **a desk outage inside a session is already filled on the next start, on the Phidias data-only login.** What is not filled, and cannot be from any history service, is the order book during the outage: depth and market-by-order events are live-only, so the DOM, heatmap and iceberg signals have a hole for that stretch. Not tested: history further back than the session open, because the desk never asks for it.
- Alpaca (stocks) back-fills the whole session from Alpaca's own history on subscribe and reconnect; the paid plan carries years of tick history (survey, October 30).

**Phidias.** A data-only Rithmic login, chosen October 9 (DECISIONS `phidias-protocol-preparation`), through R|Trader Pro in plug-in mode (`oct10-shared-host-decision`). **The prices in this note are Kevin's figures of October 31, not on file in the project, to verify with Phidias / Optimus:** about $15 a month for CME only today; about $45 for the four-exchange bundle (CME, CBOT, NYMEX, COMEX); about $25 a month for the Rithmic platform on a broker account. The Optimus question itself is not new: `docs/DASHBOARD_RESEARCH.md` (October 10) records Kevin considering Optimus and that "Optimus-specific better history, zero gaps, historical depth recovery and replacement of Databento are not established", with a support inquiry cancelled then — the same question, still open. Whether Rithmic's history depth differs between a data-only login and a broker login is **not known** to the project — the history service is Rithmic's, not the broker's, so the difference, if any, would be an entitlement, not a technical one.

**Databento.** Researched October 30 for stocks (`2026-10-30-us-equities-trade-data-research.md`, `2026-10-30-us-equities-feed-survey.md`) and earlier for futures (`docs/DASHBOARD_RESEARCH.md` line 468): Standard plan $199 a month, live data, licence fees included in the $199 on the personal-use row of the pricing page (the default CME view), one year of level-1 and one month of level-2/3 history included, more history usage-based; STATUS (October) notes the CME price "is not an all-markets licence". Databento's CME dataset (`GLBX.MDP3`) is the exchange's own feed with market-by-order; the repo knows the dataset code from the history sample only, so its exact exchange coverage (whether CME, CBOT, NYMEX and COMEX all sit in that one dataset) is **to verify on Databento's dataset page**. Databento's stock datasets are separate (Nasdaq book, a composite tape) and the research recommended Databento only later, for stock order-book analytics.

**What is true of TradeDesk today.** The Rithmic bridge (`scripts/rithmic_bridge`, through R|Trader Pro's plug-in mode) is the only futures path; everything on the futures side (trades with the exchange-stated side, depth, market by order, history, the recorder, replay, the F-row acceptances) is built on it. Databento is a different protocol and a different data shape: using it for futures means a new bridge (the research sized the stock one as "a small Python bridge process"; a futures one carrying depth and market by order is bigger) and a new acceptance pass for everything downstream. It is not a drop-in replacement for Rithmic.

## 3. What is not known (the questions worth answering before any spending)

1. **Answered (October 31, from the recordings — section 2):** an outage inside a session is filled for trades on the next start; the order book is not, and cannot be. Still open only as a smaller question: how far back than the session open Rithmic's history would reach if asked (the desk never asks; it would matter only for a desk down across a session boundary). The method, kept for the record, without touching the live desk: look at the October 27 recordings for history rows around 19:02–20:13 CT, at the gaps the three October 31 installs and the October 26 crash left and what the back-fill returned for each (all on disk), and at the desk's history request window in the code. The operating policy (`AGENTS.md#operating-policy`) allows a desk stop only to install merged code or to recover a desk that is not working, so no deliberate test outage is planned; if the recordings cannot answer the question, a controlled interruption is a separate exception for Kevin to grant, not a check Claude schedules. If the desk's request window turns out to be the limit, that is a code change, not a subscription.
2. **Does a broker Rithmic login (Optimus) really add history that a data-only login lacks?** Ask Phidias and Optimus the direct question in writing; the answer decides whether concern 1 is a $70-a-month problem or a $0 problem.
3. **Databento's CME licence terms for an individual** (the "not an all-markets licence" note): what the $199 covers for CME Group data, and the exchange's own per-user fees, if any.

## 4. The options side by side (monthly; the Rithmic / Phidias / Optimus figures are Kevin's of October 31, the Alpaca and Databento figures from the October 30 research; all to verify with each vendor)

| Option | Futures | Stocks | Options for gamma | Monthly | What it buys | What it costs beyond money |
|---|---|---|---|---|---|---|
| **A. Today, plus the planned upgrades** | Phidias data-only, CME only ($15) | Alpaca full tape ($99) | Schwab (free with the account) | **about $114** | Everything the desk does now; stock tape; gamma | Gaps when the desk is down beyond what history fills (open question 1) |
| **B. A, with the four-exchange bundle** | Phidias, 4 exchanges ($45) | Alpaca ($99) | Schwab | **about $144** | Adds gold, oil, bonds for confluence and the AI | Same gap question; more recording disk |
| **C. Broker Rithmic (Optimus)** | $25 platform + $45 data, funded account | Alpaca ($99) | Schwab | **about $169** | Possibly deeper history (question 2); order routing the desk never uses | A funded account; the never-execute rule matters more |
| **D. Databento for futures** | Databento Standard ($199; CME Group's own feed with market by order and history) | Alpaca ($99), or Databento's stock datasets at extra cost | Schwab | **about $298 or more** | Exchange-grade futures feed, four exchanges, history included; the stock book later from the same vendor | **A new futures bridge and a full re-acceptance**; Rithmic and R|Trader Pro would go; licence terms to confirm (question 3) |

Reading, honestly: D is not "the same thing for $199". It is a bigger feed at a bigger price that would also mean rebuilding the futures side of the desk. C only makes sense if question 2 comes back "yes, deeper history", and even then the recordings (question 1) may show the desk already fills what Kevin cares about. A and B are what the desk is built for.

## 5. Suggested order (no spending yet)

1. Question 1 is settled (section 2): trades are back-filled across an outage inside a session on the current login; the order book is not. That removes the main reason for option C. Remaining for Kevin: whether a hole in the order book during a rare outage matters enough to pay for anything — no vendor's history fills it either.
2. Ask Phidias / Optimus question 2 in writing (Kevin; no cost).
3. Decide between A/B and C on the answers. Keep D as the DeepDOM-style future, revisited only when stock order-book analytics are wanted and the futures bridge rewrite is priced.

## 6. Where this lives

This note; a line under "Needs Kevin → Decisions" in STATUS pointing here; DECISIONS unchanged (no decision). Related: the Alpaca plan decision (`DECISIONS.md#oct31-alpaca-deployment`), the equities feed survey and trade-data research of October 30.
