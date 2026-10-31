# Market-data connections and what they cost — Kevin's concerns, October 31, 2026 (discussion and research level; no decision)

Kevin, Saturday evening October 31, after the Alpaca feed and the Schwab book merge were installed: "I just want to get the best bang for my buck." Two concerns, captured here with what the project already knows, what it does not, and the options side by side. Nothing here is a decision; spending is Kevin's.

## 1. Kevin's two concerns, in his words (paraphrased)

1. **Rithmic data only arrives while the desk is running.** The Phidias connection is a data-only Rithmic login: cheap, but if the desk stops for any reason there is nothing recording. Kevin's understanding is that a Rithmic broker account (Optimus was named) "provides historic data regardless", at a cost of a funded account plus about $25 a month for the Rithmic platform plus about $45 a month for the four-exchange data bundle — about $70 a month — which may be worth it later for fully correct backtesting.
2. **If the broker route is taken, the connections alone reach about $170 a month** ($70 Rithmic plus $99 Alpaca). At that level, would Databento at about $199 give the same thing? And Databento does not provide the Rithmic feed — would that matter?

## 2. What the project already knows (facts on file)

**Gaps and back-fill.**
- The desk asks Rithmic for trade history on every subscribe and reconnect and merges it into the tape (`docs/LIVE_PROTOCOL.md`, the `HTO` / `HTE` window per request). A restart inside a session is filled this way: the October 30 install back-filled 282,803 history rows for ES; the October 26 crash lost 22–31 s per instrument of live lines "then every print back-filled as history" (STATUS, October 26/27).
- The October 27 power outage (19:02–20:13 CT, about 72 minutes) is recorded in STATUS as **not recorded** for every CME future. So an outage long enough, or of the wrong kind, is not filled today — whether because Rithmic's history service did not reach back that far, because the desk's request window did not cover it, or because the recovery start never asked, is **not established in our records**. See the open questions.
- Alpaca (stocks) back-fills the whole session from Alpaca's own history on subscribe and reconnect; the paid plan carries years of tick history (survey, October 30).

**Phidias.** A data-only Rithmic login, chosen October 9 (DECISIONS `phidias-protocol-preparation`), through R|Trader Pro in plug-in mode. Kevin pays about $15 a month for CME only today; the four-exchange bundle (CME, CBOT, NYMEX, COMEX) is about $45. Whether Rithmic's history depth differs between a data-only login and a broker login is **not known** to the project — the history service is Rithmic's, not the broker's, so the difference, if any, would be an entitlement, not a technical one.

**Databento.** Researched October 30 for stocks (`2026-10-30-us-equities-trade-data-research.md`, `2026-10-30-us-equities-feed-survey.md`) and earlier for futures (`docs/DASHBOARD_RESEARCH.md` line 468): Standard plan $199 a month, live data, "no license fees" on the pricing page for the default CME view, one year of level-1 and one month of level-2/3 history included, more history usage-based, personal-use conditions; STATUS (October) notes the CME price "is not an all-markets licence". Databento's CME dataset (`GLBX.MDP3`) is the exchange's own feed with market-by-order, and it covers the CME Group exchanges (CME, CBOT, NYMEX, COMEX) in one dataset. Databento's stock datasets are separate (Nasdaq book, a composite tape) and the research recommended Databento only later, for stock order-book analytics.

**What is true of TradeDesk today.** The Rithmic bridge (`scripts/rithmic_bridge`, through R|Trader Pro's plug-in mode) is the only futures path; everything on the futures side (trades with the exchange-stated side, depth, market by order, history, the recorder, replay, the F-row acceptances) is built on it. Databento is a different protocol and a different data shape: using it for futures means a new bridge (the research sized the stock one as "a small Python bridge process"; a futures one carrying depth and market by order is bigger) and a new acceptance pass for everything downstream. It is not a drop-in replacement for Rithmic.

## 3. What is not known (the questions worth answering before any spending)

1. **How far back does Rithmic's history reach from Kevin's current login, and does the desk ask for all of it?** Cheap to settle: look at the October 27 recordings for history rows around 19:02–20:13 CT and at the desk's history request window; then, on a weekday, a controlled test — stop the desk for 20 minutes during Globex, restart, and count what the back-fill returns. If the desk's request window is the limit, that is a code change, not a subscription.
2. **Does a broker Rithmic login (Optimus) really add history that a data-only login lacks?** Ask Phidias and Optimus the direct question in writing; the answer decides whether concern 1 is a $70-a-month problem or a $0 problem.
3. **Databento's CME licence terms for an individual** (the "not an all-markets licence" note): what the $199 covers for CME Group data, and the exchange's own per-user fees, if any.

## 4. The options side by side (monthly, as understood today; to verify with each vendor)

| Option | Futures | Stocks | Options for gamma | Monthly | What it buys | What it costs beyond money |
|---|---|---|---|---|---|---|
| **A. Today, plus the planned upgrades** | Phidias data-only, CME only ($15) | Alpaca full tape ($99) | Schwab (free with the account) | **about $114** | Everything the desk does now; stock tape; gamma | Gaps when the desk is down beyond what history fills (open question 1) |
| **B. A, with the four-exchange bundle** | Phidias, 4 exchanges ($45) | Alpaca ($99) | Schwab | **about $144** | Adds gold, oil, bonds for confluence and the AI | Same gap question; more recording disk |
| **C. Broker Rithmic (Optimus)** | $25 platform + $45 data, funded account | Alpaca ($99) | Schwab | **about $169** | Possibly deeper history (question 2); order routing the desk never uses | A funded account; the never-execute rule matters more |
| **D. Databento for futures** | Databento Standard ($199; CME Group's own feed with market by order and history) | Alpaca ($99), or Databento's stock datasets at extra cost | Schwab | **about $298 or more** | Exchange-grade futures feed, four exchanges, history included; the stock book later from the same vendor | **A new futures bridge and a full re-acceptance**; Rithmic and R|Trader Pro would go; licence terms to confirm (question 3) |

Reading, honestly: D is not "the same thing for $199". It is a bigger feed at a bigger price that would also mean rebuilding the futures side of the desk. C only makes sense if question 2 comes back "yes, deeper history", and even then a 20-minute test (question 1) may show the desk already fills what Kevin cares about. A and B are what the desk is built for.

## 5. Suggested order (no spending yet)

1. Settle question 1 with the October 27 recordings and one controlled 20-minute stop on a weekday evening (Claude; no cost).
2. Ask Phidias / Optimus question 2 in writing (Kevin; no cost).
3. Decide between A/B and C on the answers. Keep D as the DeepDOM-style future, revisited only when stock order-book analytics are wanted and the futures bridge rewrite is priced.

## 6. Where this lives

This note; a line under "Needs Kevin → Decisions" in STATUS pointing here; DECISIONS unchanged (no decision). Related: the Alpaca plan decision (`DECISIONS.md#oct31-alpaca-deployment`), the equities feed survey and trade-data research of October 30.
