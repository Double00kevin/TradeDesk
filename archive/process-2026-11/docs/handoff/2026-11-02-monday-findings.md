# Monday November 2, 2026 — first trading day after the weekend installs: what was checked, what was found


## Checks that passed (evidence)

| Check | Result |
|---|---|
| Weekend anchor rule on a trading day (PR #126, item 3 of its checklist) | gamma panel chain line at 10:23 ET: "spot 140.7 (Schwab underlying price) · underlying last 140.66 · option quotes to Nov 2, 10:23:44 EST" — quotes live, no switch, no "not used" wording; `/api/desk/snapshot` `spotBasis` "live underlying price" at 10:02 ET |
| Gamma panel labels (PR #124) | every zero-gamma row says its rule (0-Cross full-window 159.14, near price 146.78, spot-repriced 140.60; the panel's own 80-strike selection 140.58); concentrations "(net)", activity "(call side)" / "(put side)" / "(call + put, gross)"; EM rows show the formula |
| Chain quality | 266 contracts, all provider Greeks, 0 modelled, 0 excluded, OI missing 0; expiries 2026-11-02 and 2026-11-04 |

## Found this morning — to fix in one batch (low risk, wording / housekeeping; no calculation change)

3. **NQ option quotes on Rithmic nobody asked for knowingly.** `runtime/live-store/<day>/rithmic/CME_NQZ6_C26100 … C27300` (best bid/ask only, ~50 KB an hour each) recorded on October 26, 28 and 30 (MNQ strikes on the 28th) and today from 20:00 CT Sunday (the desk's restart) until 07:08 CT; not on the 27th, 29th, 31st or November 1. Opening the built-in browser pane at 09:44 CT did not restart them, and no saved workspace or the browser-state mirror holds an NQ chart on the `cme` source, so the watching client is still unidentified. They come from the gamma service's `OptionsBoard` (options on the future, Rithmic), started when a futures market is watched with gamma mode `cme`, or mode `auto` while the Schwab chain is unavailable (`server/desk/gex.mjs` `refresh`, the fallback after `fromSchwab`); once started, a board is not stopped when Schwab comes back, only when the market is unwatched. Kevin does not recall an NQ chart. To do: find the watch (which chart / layout, which mode), state it on the panel, stop the board when the automatic source has returned to Schwab, and decide whether to keep recording these quotes (they prove the account delivers CME option quotes on NQ, which the capability text says needs an entitlement — update that text).
4. **Leftover temp files.** 2,859 `runtime/desk/browser-state.json.<uuid>.tmp` files (247 from October 23, 2,476 from October 24, 25 from October 27, 109 from October 28, 2 from October 31). The atomic write in `server/desk/browser-state.mjs` leaves its temp file behind when the rename fails or races. Fix the leak (remove the temp on failure; one writer at a time), delete the leftovers at install.
5. **"From last" column on the gamma panel** measures from the live print on the chart (140.96 / 141.01 in Kevin's two screenshots), not from the chain's underlying last (140.66), so the same 144 wall read +304 then +299 ticks on one chain. Correct, but unlabelled: name the reference ("from the live print") in the header or hover.

## Seen directly in Kevin's Chrome at 10:36–10:38 CT (Claude drove the desk UI through Claude in Chrome)

Passed:

- **Combined Schwab book on SPY, first trading day (PR #119).** DOM panel on `schwab|US:SPY`: bids 762.65 × 470, 762.64 × 200, 762.63 × 840; asks 762.67 × 640 (1 order), 762.68 × 3,000 (8), 762.69 × 160 (1), 762.70 × 1,640 (4), 762.71 × 120 (1); the `#Ord` column counts the venues / market makers at each level; status "book ready · spread 3 ticks (0.03) · BBO ≠ book · US via schwab · tick 0.01 · MBP 21×20 levels (721.51–799.86) · beyond: not covered · Schwab books, NYSE + Nasdaq combined". The chart's "Resting liquidity (book)" column on the same market drew the same levels.
- **Gamma panel on SPY**: "live level 1 (LEVELONE_OPTIONS): 10 near-ATM contracts · last Nov 2, 10:36:12 EST — IV, Greeks, OI and volume between chain polls"; 320 contracts, all provider Greeks. On SPCX at 10:38 the chain line read "spot 141.3" alone (the two prices agreed).

Found (added to the batch):

11. **Two different "previous close" references on the same stock.** The DOM header on Schwab SPY: "vs prior settlement 2026-10-29 769.36"; the charts: "vs prev close 757.12 (10-30)". On Monday the reference should be Friday October 30. Cause found: the DOM's prior close (`src/desk/dom.ts` `instrumentContext`) takes the dated `SP` line, and for Schwab stocks the only dated one comes from the minute-history poll (`server/desk/schwab.mjs` `previousClose()`: Schwab's `previousClose` / `previousCloseDate` from the price-history call with needPreviousClose), which Schwab answered with October 29 this morning; the streamer's own previous close (field 12, line 893) is sent undated and therefore "not used". The chart takes the last daily bar, which is right. Fix: date-check Schwab's previous close against the last daily bar (prefer the daily bar when Schwab's date is older than the previous trading day) and give the streamer's field 12 the previous trading date so the two agree. ES on Rithmic is fine (DOM "prior settlement 2026-10-30 7614.00", chart "prev close 7614.50 (10-30)": settlement versus last trade, both dated right).
12. **Heatmap panel on a Schwab market is empty** ("Regime: no data (gap)"): the one-second Schwab book snapshots do not feed the heatmap. Probably by design (the heatmap wants a continuous depth feed); write that on the panel instead of "no data (gap)".

## Seen in the built-in browser pane at 09:44–09:50 CT (its own layout; nothing of Kevin's touched)

Passed:

- **ES on Rithmic on a trading day:** DOM "book ready · MBO · spread 1 tick", 21 levels a side with order counts, "last 7685.25 · vs prior settlement 2026-10-30 7614.00 · vol 697.3K · 556.0K trades · exch vol 697.9K"; Time & Sales 64–82 prints a second with aggressor side; 5m footprint "data ready", ΣV 10.9K on the forming bar, "vs prev close 7614.50 (10-30)"; the snapshot's last print 33 ms old. The weekend reconnect left nothing behind.

Found (added to the batch):

15. **A 15-second chart says "prev close: not loaded"** (the pane's ESZ6 15s heatmap) while the 5m chart of the same instrument shows "vs prev close 7614.50 (10-30)". The daily history is per chart; the short-interval chart should take the same reference.

## Phases for the fix batch (files do not overlap; each can be its own branch, agent or session, all through the local gate, one install after the close)

- **Phase A — what the screen says (UI only).** Items 1, 2, 5, 8, 9, 10 (the chart's disabled line), 12, 15. Files: `src/desk/chart/chart.ts` (feature states), `src/core/capabilities.mjs`, `src/desk/context.ts` (instrument dialog), `src/desk/panels/gamma-panel.ts` ("from the live print"), the heatmap panel's empty-state text, the chart's prev-close reference. Tests: the existing label tests plus one per new sentence.
- **Phase C — housekeeping.** Items 4, 14, 7. Files: `server/desk/browser-state.mjs` (temp-file leak, one writer), the Connection & recording dialog (labels, confirm, per-source status), plus the one-time deletion of the 2,859 leftovers at install.

## Installed (13:14 CT) and what the first look afterwards found

All three phases merged (839da30, eae8c80, 6fb1eff) and installed at 13:14 CT during the session on Kevin's word ([install handoff](2026-11-02-install-monday-batch.md)): items 2, 4, 8, 9, 12 and 15 seen working on the live desk or in the hub log; items 3, 6 and 11 confirmed through the log and the snapshot endpoint; items 1, 10 and 14 rest on the branches' tests until Kevin's desk checklist (the chart with gamma on, a Schwab chart's volume line, the Disconnect button). Residuals for the next batch:

16. **Two previous-close values on a Schwab stock, now both dated Friday.** The DOM reads 755.72 (Schwab's previous-close field) and the charts 757.12 (the daily bar's close, which looks like the extended-hours last: Saturday's chain line had "underlying last 755.72 at 16:15 ET" and "Schwab underlying price 757.12 at 20:00 ET"). Pick one definition, the official close, for both, and label it.
18. **The snapshot's gex section is empty until a desk window watches the market with gamma on**; a script reading `/api/desk/snapshot` right after a restart sees nothing for SPCX until Kevin's window reconnects. Either compute on request or say "not watched" in the section.

## Desk checklist, run by Claude at 13:52–13:55 CT on the installed 6fb1eff (built-in browser pane, its own layout; nothing of Kevin's touched)

All five items of the [install handoff's checklist](2026-11-02-install-monday-batch.md) PASS, so items 1, 10 and 14 no longer rest on tests alone. The Disconnect button's ask-first step was not exercised: if it failed, a click would stop a live feed during market hours; it stays on its test.

| # | Check | Seen |
|---|---|---|
| 3 | SPY DOM on Schwab | "vs prior settlement 2026-10-30 755.72" |

Found while doing it (next batch):

    - 13:27–13:28 CT (no restart nearby; reason "not delivered by the live stream"): SPCX 19:27Z 16,152 / 136 against 14,615 / 123; SPY 19:27Z 8,987 / 197 against 7,596 / 172; SPY 19:28Z 6,650 / 146 against 6,316 / 140.
    - 14:03 CT: SPY 20:03Z 11,995 / 238 against 11,510 / 223.

    So on the free feed a minute can come up short by about 15 % of its shares, and those prints are not fetched back (the follow-up proposed in the [phase B handoff](2026-11-02-monday-b-numbers.md)). Cause not known. The local gate does not explain it: none of these minutes overlapped one of today's 27 gate runs (the 20:03Z minute began 3 s after one ended). The log's "usually the opening burst" is wrong for these lines. Understand this before the paid `sip` switch (Kevin holds the purchase until then), which carries far more prints. Fetching a short minute back changes the recovery path, so it needs Kevin's one deployment decision.


22. **Most prints on the free feed have no known side.** Monday's live prints in regular hours: SPCX 80.6 % of shares (77.5 % of prints) traded inside the spread, so "unknown"; SPY 61.8 % (58.3 %). The side comes from the quote rule, and on `iex` the only quotes are IEX's own. So delta, cumulative delta and the buy / sell split of the footprint rest on about 20 % of SPCX's shares and 38 % of SPY's. Labelled as inferred on screen, but the share is not stated. Whether `sip`'s national quotes shrink it is not measured; it bears on the purchase, Kevin's call. State the share on the chart whatever the answer.

## Still to look at today
- When Kevin buys Algo Trader Plus (on hold, item 19) and switches `iex` → `sip`: the volume column jump on SPCX / SPY, and the bar cross-check line in the log for the next minute.
