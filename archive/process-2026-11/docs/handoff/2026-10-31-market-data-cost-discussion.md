# Market-data connections and what they cost — Kevin's concerns, October 31, 2026 (discussion and research level; no decision)


## 1. Kevin's two concerns, in his words (paraphrased)

1. **Rithmic data only arrives while the desk is running.** The Phidias connection is a data-only Rithmic login: cheap, but if the desk stops for any reason there is nothing recording. Kevin's understanding is that a Rithmic broker account (Optimus was named) "provides historic data regardless", at a cost of a funded account plus about $25 a month for the Rithmic platform plus about $45 a month for the four-exchange data bundle — about $70 a month — which may be worth it later for fully correct backtesting.

## 2. What the project already knows (facts on file)

**Gaps and back-fill.**
- The desk asks Rithmic for trade history on every subscribe and reconnect and merges it into the tape (`docs/LIVE_PROTOCOL.md`, the `HTO` / `HTE` window per request). A restart inside a session is filled this way: the October 30 install back-filled 282,803 history rows for ES (`docs/handoff/2026-10-29-traderbot-snapshot.md`, the live-desk check); the October 26 crash lost 22–31 s per instrument of live lines "then every print back-filled as history" (STATUS, October 26/27).
- The October 27 power outage (19:02–20:13 CT, about 72 minutes) is recorded in STATUS as **not recorded** for every CME future, although the recovery start at 20:13:51 CT asked for history. The code settles two of the possible causes: on a fresh subscribe the desk asks Rithmic for trades **from the session start** (`server/desk/service.mjs` ~629, the 17:00 CT open that day), and on a reconnect or gap from the last tape time; every subscribe opens a history window. So the desk did ask for 17:00–20:13. **Answered on October 31 from the recordings (read-only, nothing on the desk touched):** the gap's trades are in the recordings as history. The recovery start's request at 20:13:55 CT asked from the 17:00 CT open and Rithmic answered the whole session in 1 to 4.3 seconds per instrument (ESZ6 2.6 s, NQZ6 2.3 s, 6EZ6 1.0 s, MNQZ6 4.3 s for 169,529 rows); the rows carry the history marker, not the live one, which is why the October 27 bullet in STATUS reads "No recording 19:02–20:13:56 CT" — a gap measured on the live records. Per instrument (`runtime\live-store\2026-10-28\rithmic\<symbol>\01.ndjson.gz`, the rows between the `HTO` and `HTE` markers, by their source time):

| Instrument | History rows returned | 17:00–19:02 CT (before the outage) | Live rows the desk had recorded itself for the same stretch | **19:02–20:13 CT (inside the outage)** |
|---|---|---|---|---|
| ESZ6 | 25,569 | 11,441 | 11,441 | **14,121** |
| NQZ6 | 21,427 | 11,143 | 11,143 | **10,274** |
| 6EZ6 | 3,972 | 1,175 | 1,175 | **2,796** |
| MNQZ6 | 169,529 | 80,028 | 80,028 | **89,388** |

The before-outage counts match the live recording to the row for all four instruments (with the same 19:02:00 CT cut applied to both columns), which says Rithmic's history is the same trade stream. The two time buckets do not add up to the "history rows returned" column because 7 / 10 / 1 / 113 rows carry source times in the four seconds after the restart, before the end marker. So for trades, **a desk outage inside a session is already filled on the next start, on the Phidias data-only login.** What is not filled is the order book during the outage: the desk's Rithmic history path recovers trades only (the bridge's history requests are `trades` and `bars`; `rebuild` fetches a fresh book image, not the past — `server/desk/service.mjs`), so depth and market-by-order events for that stretch are missing and the DOM, heatmap and iceberg signals have a hole there. That is a limit of the desk's current Rithmic integration, not of every vendor: Databento, for one, sells historical order-book events and snapshots (its MBO schema), and the Databento paragraph above notes one month of level-2/3 history in the $199 plan — but using that would be a new integration under its own licence terms (questions 2 and 3), not something the current desk can ask for. Not tested: history further back than the session open, because the desk never asks for it.

**Phidias.** A data-only Rithmic login, chosen October 9 (DECISIONS `phidias-protocol-preparation`), through R|Trader Pro in plug-in mode (`oct10-shared-host-decision`). **The prices in this note are Kevin's figures of October 31, not on file in the project, to verify with Phidias / Optimus:** about $15 a month for CME only today; about $45 for the four-exchange bundle (CME, CBOT, NYMEX, COMEX); about $25 a month for the Rithmic platform on a broker account. The Optimus question itself is not new: `docs/DASHBOARD_RESEARCH.md` (October 10) records Kevin considering Optimus and that "Optimus-specific better history, zero gaps, historical depth recovery and replacement of Databento are not established", with a support inquiry cancelled then — the same question, still open. Whether Rithmic's history depth differs between a data-only login and a broker login is **not known** to the project — the history service is Rithmic's, not the broker's, so the difference, if any, would be an entitlement, not a technical one.


**What is true of TradeDesk today.** The Rithmic bridge (`scripts/rithmic_bridge`, through R|Trader Pro's plug-in mode) is the only futures path; everything on the futures side (trades with the exchange-stated side, depth, market by order, history, the recorder, replay, the F-row acceptances) is built on it. Databento is a different protocol and a different data shape: using it for futures means a new bridge (the research sized the stock one as "a small Python bridge process"; a futures one carrying depth and market by order is bigger) and a new acceptance pass for everything downstream. It is not a drop-in replacement for Rithmic.

## 3. What is not known (the questions worth answering before any spending)

1. **Answered (October 31, from the recordings — section 2):** an outage inside a session is filled for trades on the next start; the order book is not, on the desk's current Rithmic path (historical order-book data exists elsewhere, e.g. Databento, at the price of a new integration). Still open only as a smaller question: how far back than the session open Rithmic's history would reach if asked (the desk never asks; it would matter only for a desk down across a session boundary). The method, kept for the record, without touching the live desk: look at the October 27 recordings for history rows around 19:02–20:13 CT, at the gaps the three October 31 installs and the October 26 crash left and what the back-fill returned for each (all on disk), and at the desk's history request window in the code. The operating policy (`AGENTS.md#operating-policy`) allows a desk stop only to install merged code or to recover a desk that is not working, so no deliberate test outage is planned; if the recordings cannot answer the question, a controlled interruption is a separate exception for Kevin to grant, not a check Claude schedules. If the desk's request window turns out to be the limit, that is a code change, not a subscription.
2. **Does a broker Rithmic login (Optimus) really add history that a data-only login lacks?** Ask Phidias and Optimus the direct question in writing; the answer decides whether concern 1 is a $70-a-month problem or a $0 problem.
3. **Databento's CME licence terms for an individual** (the "not an all-markets licence" note): what the $199 covers for CME Group data, and the exchange's own per-user fees, if any.


| Option | Futures | Stocks | Options for gamma | Monthly | What it buys | What it costs beyond money |
|---|---|---|---|---|---|---|

Reading, honestly: D is not "the same thing for $199". It is a bigger feed at a bigger price that would also mean rebuilding the futures side of the desk. C only makes sense if question 2 comes back "yes, deeper history", and even then the recordings (question 1) may show the desk already fills what Kevin cares about. A and B are what the desk is built for.

## 5. Suggested order (no spending yet)

1. Question 1 is settled (section 2): trades are back-filled across an outage inside a session on the current login; the order book is not. That removes the main reason for option C. Remaining for Kevin: whether a hole in the order book during a rare outage matters enough to pay for anything — on the current Rithmic path nothing fills it; a vendor with historical order-book data (Databento) could, only through a new integration (option D, with questions 2 and 3 still open).
2. Ask Phidias / Optimus question 2 in writing (Kevin; no cost).
3. Decide between A/B and C on the answers. Keep D as the DeepDOM-style future, revisited only when stock order-book analytics are wanted and the futures bridge rewrite is priced.

## 6. Where this lives

