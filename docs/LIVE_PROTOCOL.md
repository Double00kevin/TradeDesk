# TradeDesk live desk — architecture, protocol and methods

Code is the source of truth; this page describes it as of October 10, 2026. Analysis only: nothing in the desk places, modifies or cancels orders, and the bridge logs into market data (MD) and history (IH) only.

## Pieces

| Piece | File(s) | Role |
|---|---|---|
| Launcher | `TradeDesk.cmd`, `scripts/desk/TradeDesk.ps1` | One click: finds/installs Node ≥ 22.13, `npm ci` when the lockfile changes, builds the UI and the bridge when sources change, asks once for the R\|Trader Pro login (Windows Credential Manager), starts the server hidden, opens an app window. `stop` shuts down gracefully through a local token. |
| Rithmic bridge | `scripts/rithmic_bridge/*.cs` | R\|API+ .NET 13.7 in plug-in mode through R\|Trader Pro (MD 127.0.0.1:3010, IH 127.0.0.1:3012), app id `kehi:TradeDesk.RithmicBridge` 0.1.0. JSON-array lines on stdout, JSON commands on stdin. |
| Desk server | `server/hub.mjs`, `server/desk/*.mjs` | Sources (Rithmic bridge, Schwab, simulator), per-instrument market engine, recorder, replay, signals, alerts, gamma, WebSocket fan-out at `/ws`. Loopback only. |
| Desk UI | `desk.html`, `src/desk/**` | Dockview workspace with pop-outs: charts (candles/footprint/heatmap), DOM, time & sales, MBO, watchlist, scanner, correlation, signals, gamma, alerts, pattern backtest, journal, replay, stats. |

## Bridge lines (stdout)

Every line is one JSON array; `key` is `EXCHANGE:SYMBOL`; times are µs since epoch; `cb` is `I` image, `U` update, `H` history.

| Line | Fields |
|---|---|
| `T` / `TC` | key, cb, sourceTime, price, size, aggressorSide (`B`/`S`/``), aggressorOrderId, passiveOrderId, condition, receiveTime, volumeBought, volumeSold, requestId, [tradeId]. `TC` = condition trade. `tradeId` (optional, field 14) is the source's own trade identifier; the Rithmic bridge does not send one. |
| `TX` / `TR` | Trade cancel / correction — the desk's own contract (see [Trade corrections](#trade-corrections)): `TX` key, cb, sourceTime, tradeId, reason, receiveTime; `TR` key, cb, sourceTime, tradeId, price, size, aggressorSide, reason, receiveTime. **No current provider path emits them**: the Rithmic bridge sends none and the simulator sends synthetic ones only when `settings.simCorrections` is set. |
| `BB` | key, side (`B`/`A`), price, size, orders, implied, time, cb — best bid/offer. |
| `QI` | key, rp, time, bids[[price,size,orders,implied]], asks[...] — market-by-price image. |
| `Q` / `QE` | key, side, price, size (0 = remove), orders, implied, updateType (S/B/M/E), cb, time / end-of-group marker. |
| `D` / `DE` | key, op (`I`/`N`/`C`/`X`), side, price, size (−1 = not supplied), orderId, priority, previousPrice, sourceTime, cb / end of rebuild (rp). Market by order. |
| `HI LO OP CL SP OI TV MM` | Session high/low/open/close, settlement, open interest, exchange volume, market mode. |
| `BAR` / `BARE` | History bars (type, start, end, OHLC, volume, trades, buy/sell aggressor volume, VWAP, settlement, date, per-price profile [price, none, buy, sell, counts…]) / end. |
| `REF INC SR EX OL IU VAP` | Reference data, price increments, search results, exchanges, option list, instruments by underlying, volume at price. |
| `HTE` | End of a trade-history (`trades`) request. (`HTO`, the start of a history window, is written by the desk into recordings — see Recorder and replay.) |
| `S` | state (`connecting`/`connected`/`reconnecting`/`degraded`/`stopped`), reason, detail. |
| `ACK`, `AGG`, `GAP` | Command result; aggregator status (DBO only when not aggregated); market-data lines shed under output back-pressure (count) — the server then rebuilds the book and back-fills trades. |

Commands (stdin): `hb`, `stop`, `sub` (ex, sym, depth, mbo), `unsub`, `trades` (start, end), `bars`, `search`, `ref`, `exchanges`, `options`, `chain`, `vap`, `rebuild`. Up to 512 subscriptions (futures plus option chains). Exit codes: 0 operator stop or heartbeat lost, 3 no saved login, 5 login rejected / forced logout / administrative, 10 retryable (the server restarts after 5, 10, 30, 60 s).

## Server → browser

`snapshot` (full state; side-effect free) then `tick` deltas every 50 ms: trades by contiguous index (delta-encoded columns, nothing dropped or capped), absolute book/MBO levels, heat columns by lifetime index (250 ms keyframe + delta encoding; 30 min fine, 2 s coarse for the session), BBO/stats, changed signals. A client that falls more than 32 MB behind receives a fresh snapshot instead. Other messages: `status` (1 Hz), `alert`, `alerts`, `gex`.

## Aggressor side

CME MDP 3.0 publishes the aggressor on each trade summary ([`AggressorSide`, tag 5797](https://cmegroupclientsite.atlassian.net/wiki/spaces/EPICSANDBOX/pages/457227733/MDP+3.0+-+Market+Data+Incremental+Refresh+-+Trade+Summary): 1 = buy, 2 = sell, 0 = no aggressor — at market open, after a pre-open or pause, and when a customer order trades against a Globex-generated implied price). Rithmic passes it through as `AggressorSide` `B`/`S`. The desk keeps unknown as unknown: footprint cells hold sell / buy / no-aggressor volume separately and delta uses only known sides. Whether every Rithmic print carries the side in plug-in mode is confirmed only by a live session (STATUS lists this check).

## Recorder and replay

**Pending segment-format delivery:** the segment format is staged (FIX9 cumulative patch), not installed; current delivery/acceptance is in STATUS.md. The staged recorder writes source lines as `[receiveUs, …line]` under `runtime/live-store/<day>/<source>/<instrument>/`. The first segment is `HH.ndjson.gz`; each subsequent recorder run in that hour exclusively creates `HH.p001.ndjson.gz`, `HH.p002.ndjson.gz`, and so on, leaving existing segments unchanged. Each segment has its own matching `.idx.json` sidecar. Readers use numeric part order and decode each segment independently, keeping a damaged segment's readable prefix while continuing through later valid segments. Coverage retains damaged/unreadable segment identity and uncertain receipt intervals; an interval runs from the recording's own last readable receipt before a cut to its first receipt after it (searched a day either side of the selected range), is shown clipped to the range with the actual boundaries kept, and is not reported when it lies outside the range. It cannot infer a missing-trade count or an exact power-loss time. Closed recording copies must include every segment and available sidecar, with matching fingerprints.

Retention remains 30 days / 50 GB, oldest whole days first and never today. Replay feeds the same market engine at 0.5×–300× with seek. Staged (FIX9): a replay checkpoint (on disk or kept in memory for seeks) is one capture of position, market state and read identity, taken synchronously in the replay's control queue while it is not playing. The read identity is what the replay's readers actually consumed: each hour's segment listing as seen and, per segment, the bytes read with their SHA-256 (inherited through a resumed checkpoint). A checkpoint is reused only while the recording still holds exactly those bytes and listings (a segment read to its end may have grown only if nothing after it was read); otherwise it is refused, kept checkpoints are dropped, and the position is rebuilt by replay from the range start. Older checkpoints without this identity are rebuilt by replay. Desk shutdown is one boundary for replays: once it begins, every new replay request (control, open, reopen) is refused, controls queued earlier that have not started are refused at their turn, the control already running finishes, and each replay's shutdown capture then takes its own turn in that replay's control queue. A Close already running is waited for until its pending checkpoint write and the removal of its saved entry and checkpoint are done; every Close running when shutdown begins is kept until its outcome is read, so a Close that fails (or succeeds) while another replay is still being persisted is still counted and its failure named. A capture, checkpoint-write, saved-list or Close failure never skips closing replays, GEX, sources, the recorder or windows; every failure is logged and named in the shutdown error, and a replay whose checkpoint was not written is reopened by replay from its saved position. The Rithmic bridge's logout counts only when the bridge itself reported a stop whose cleanup calls returned and then exited with code 0; a recording write that fails while the recorder closes is a shutdown failure. The hub records the outcome in `runtime/desk/shutdown-result.json` (`state` stopping, then stopped with `ok`, `errors` and the step report) under the launcher's request id and the desk's pid, and exits with code 1 after a failed stop; the launcher reports stopped cleanly, stopped with errors, or outcome unknown (no current result, a result from another stop, or a stop that never finished). These corrections await review, delivery and acceptance.

Lines the desk itself writes into a recording (Oct 12 checkpoint fixes):

- `REF` is recorded as `['REF', key, rp, fields]` under the market's key, for desk markets only (the bridge's field 1 is a request id; recordings made before this fix hold no `REF` at all — their reference data is not available in replay). Replay applies it (rp 0 only) at its receive time.
- `HTO` — key, reason (`subscribe` / `reconnect` / `gap`), fromSeconds, requestId: a trade-history window opened for that request (the desk asked for back-fill). Each request has its own window: a recovery (`GAP`) while the initial back-fill is still loading opens a second window and neither discards the other's rows; an `HTE` closes only its own request's window (history rows carry their request id, `T` field 13). Replay opens each window at the same tape position, so the back-fill (`T` with cb `H`, ended by `HTE`) is merged where live merged it. Recordings without `HTO` (before Oct 12): the window is inferred at the last fresh subscription (`INC`) or data-loss recovery (`GAP`) before that request's first history row.
- `HTF` — key, requestId, reason: a history request ended without its `HTE` (timeout, or it could not be sent). The rows that did arrive are merged and the history is marked failed; replay does the same at that point. An `HTE` with an error code also merges its rows and marks the history failed.

History order. Rithmic sends trade history newest first, ties included: in the Oct 12 recording every multi-price fill set of one aggressive order at one exchange time arrives in the live feed in price-priority (sweep) order (ES 7/7, NQ 261/261) and in the history in exactly the reverse order (ES 241/241, NQ 5,782/5,782); where both runs saw the same seconds, every non-trivial tie of the history is the exact reverse of the live feed's (ES 32/32, NQ 66/66). The desk reverses a response that arrives in descending time order (and a one-time-only response from Rithmic) before merging, so history rows are in exchange order. Before Oct 12 they were merged with ties reversed — in live as well as in replay.

Back-fill merge (live and replay, `planHistory` in src/core/tape.mjs). For every (source time, price, aggressor side) group of history rows up to the time of the first live trade after the window (later rows are live already and ignored), the rows are compared with the tape's observed prints of that group — a late print by its source time wherever it was placed, a corrected one by its original values — and only quantity the tape does not hold is inserted. A group the tape does not hold at all (the window's gap) is inserted whole: identical prints are separate trades. The provider's history can split one live print into several rows, so a partly held group is not matched row by row: rows exactly matching an unmatched tape print are dropped first; when the rest cannot be, or can only partly be, made into the missing quantity, the group is counted in `historyAmbiguous` (nothing is invented or split). Where the history reports an aggressor side the tape does not hold while the tape holds more of another side at that time and price, the inserted quantity is counted in `historySideConflicts`: without trade ids one trade reported with two sides cannot be told from two trades, so the quantity is kept and the doubt is shown (market status, snapshot, Session stats). Rows before the window go after the tape rows with the same or earlier time; rows inside it at the window, in the history's (exchange) order. A desk restart therefore fills exactly its outage in replay (the earlier run's trades are already on the tape), as it does live.

Provenance. A trade the earlier run received live keeps that flag in replay; a desk that started at the restart holds the same trade as history. On the Oct 12 hour the two agree row for row in order, value and quantity; only that flag differs (ES 948 / NQ 879 rows). No bar, study or pattern value reads it for bars with trades.

<a id="five-times"></a>
## Five different times (G1-S7)

These are kept apart everywhere; none is substituted for another.

| Time | What it is | Where it lives | Used for |
|---|---|---|---|
| **Source time** | The time the source stamps on the event (exchange/provider time when supplied). | `T` field 3 (`sourceTime`); quote/book `time`; history bar `start`. | Tape order and bar placement; shown in the tape and readouts. |
| **Receive time** | When the desk received the line. | Recorder prefix `receiveUs`; `T` field 10 (`receiveTime`); `TX`/`TR` last field. | Availability (below). Never used to place a trade in a bar, except a late print (next row). |
| **Availability** | The earliest moment a value may influence anything. A line is available at its receive time; history rows when their response arrives. | Live: processing order. Replay: the replay clock — at clock C only lines with `receiveUs ≤ C` have been applied. A replay chart's history is capped at the replay's first event (`clampReplayBars`). Every snapshot and tick of a replay market carries `at` = { `lines` (recorded messages applied so far, every kind, receive-time ties in recorded order), `clockUs` } — the position the message's content is complete through (`DeskService.availability`). | No future data: everything a window shows at C (bars, studies, profiles, readout text, Pattern Builder inputs and results) equals what a recording ending at C produces (`tests/desk-replay-causal.test.mjs`). |
| **Bar coordinate** | The bar a trade is counted in. | `tape.time` (the source time, or for a late print the previous print's time) → time bars by period, other bar kinds by arrival order. | Charts, studies, rules. A late print (source time earlier than the tape's previous print) is placed at the previous print's time — the bar that print is in, which is usually but not necessarily the period open when it arrived (if no print arrived in that period yet, it is the earlier period) — its own source time kept (`tape.lateSource`, tape `late`). |
| **Completion** | When a bar stops being the forming bar. | Pattern Builder runs: every bar except the last (forming) one; a bar ends at start + period (time bars) or at the next bar's start. Alerts: a time bar completes when the market's data time passes its end or a later bar exists. | A completed bar can still be revised afterwards (a correction, a late print, or an in-order print received after quotes already passed the period end). Revisions are flagged (`corrected`/`uncertain`/`late` counts) where they come from corrections or late prints; an in-order print after completion is not flagged (limit). Alerts judge each bar once and never fire in hindsight; a backtest run uses the bars as they stand when it runs and records the replay position `at` it read them at; its results, chart markers, export and journal buttons are cleared as soon as the replay moves back to an earlier position — whatever undid it (a trade, a correction or cancel, a quote, reference data or a gap), since a correction can arrive later without a new trade (`replayRewound`, tests/desk-replay-rewind.test.mjs). Exports and journal analysis records carry that position. |

<a id="trade-corrections"></a>
## Trade corrections (G1-S6; desk contract, not provider behaviour)

A trade is named by its source trade id (`T` field 14). Nothing is deleted: the tape row stays, the first observation of a changed row is kept (`tape.originals`, sent to windows as `tapeNotes`) and every correction is logged with its outcome (`corrections` in the snapshot; Stats panel row "Trade corrections").

| Event | Effect from the moment it is applied |
|---|---|
| `TX` cancel | The row's size becomes 0 and it is flagged CANCELLED: it adds no volume, sets no price (high/low/last/VWAP), is in no bar, footprint, profile, order grouping or count; the tape panel lists it struck through (`CXL`). A second cancel is logged `duplicate`. |
| `TR` correction | Price, size and side are replaced (flag CORRECTED; tape `COR`). An empty side means **unknown**, not unchanged. A correction after a cancel reinstates the trade with the corrected values. A correction without a price or a positive whole size cannot be applied: the trade is flagged UNCERTAIN (`?`), its values unchanged, logged `incomplete`; Pattern Builder treats every value from that bar to the end of its session as unknown. |
| Unknown trade id | Logged `unmatched` and kept waiting; applied (`applied-late`) if that trade arrives later. A trade outside the recording (a gap, before the range) stays unmatched. No id at all: `no-trade-id`, nothing changes. Two trades with the same id: the newest is the one a correction names (counted). |

**Time and availability.** A correction is applied when its line is processed: live, on receipt; in replay, when the replay clock reaches its receive time — never earlier. Seeking back before it rebuilds the state without it; checkpoints, step, seek and restart reach identical state (tests/desk-corrections.test.mjs). A completed bar can therefore change after it completed: bars carry `corrected`/`uncertain`/`late` counts (chart readout, backtest flags). Pattern alerts judge a bar once, when it completes; a later correction never fires it in hindsight, but a correction to the forming bar is used. Order-flow signals already published are not revised by corrections (limit).

**Late prints.** A print whose source time is earlier than the tape's previous print is placed at that previous time (the tape stays in order) and flagged LATE; its own source time is kept (`tape.lateSource`) and shown in the tape (`late`). Bars count it at that placed time: the previous print's bar, usually the period open when it arrived but not necessarily (not the receipt-time period when no print had arrived in that period yet).

**Source support (Stats panel).** Simulator: synthetic (option). Rithmic: not supplied — the bridge emits no corrections and whether R|API+ delivers trade corrections in plug-in mode is unverified. Schwab level 1: not applicable. A replay shows the recorded source's label.

## Order-flow signals (our implementation, not validated against any vendor)

| Signal | Rule |
|---|---|
| Iceberg | A resting order (exchange order id) is filled for more than the largest size it ever displayed, or its displayed size is replenished after a fill (same id: size up, queue priority reset at the same price, or re-added). Needs MBO and the passive order id on trades. |
| Sweep / stop run | One aggressive order (same aggressor order id; otherwise same timestamp and side) trades through ≥ 3 price levels; "stop run" when it also takes out the session high/low. |
| Absorption | Aggressive volume into one level within 10 s reaches max(25, 4 × 99th percentile aggressive order size) while price never trades through; marked broken if it later does. |
| Book speed | MBP + MBO updates per second per 250 ms heat column (chart pane). |

## Options gamma (DeepGamma-style)

Method `cumulative_strike_gex_proxy_v1`, ported from TTD-V2 `levels/options_levels.py` and checked to reproduce V2's stored levels exactly (tests/desk-gex.test.mjs on real 2026-10-02 QQQ/SPY snapshots): signed GEX = ±gamma × OI × multiplier × spot² (+calls / −puts is a labelling convention, not dealer positioning); call resistance, put support, cumulative-strike 0-cross (full window and ±5 %), peak |GEX| strike, top-3 call/put concentrations, low-gamma air pockets, and the same on 0DTE.

Sources: **Schwab option chains** (TradeDesk's own Schwab connection; provider gamma and open interest; chain refetched at most once a minute per symbol) — stocks/ETFs get levels at their own strikes, NQ/MNQ use QQQ and ES/MES use SPY projected the TTD-V2 way: futures price = ETF strike × (futures last / ETF last). The ratio is live when both last prices are fresh (≤ 15 s apart, ≤ 2 min old), otherwise the chain's own underlying quote with the futures price seen within 2 minutes of it, otherwise the last good ratio labelled with its time. **Options on the future** (Rithmic chain → quotes/OI → Black-76 implied vol and gamma) is used for other futures, or chosen explicitly, and needs CME options data on the Rithmic account; the simulator provides it offline. Automatic mode: Schwab first for NQ/ES and stocks, options on the future otherwise or as fallback.

## Schwab (stocks, ETFs, option chains)

TradeDesk's own Schwab connection (`server/desk/schwab.mjs`). Login: `TradeDesk.cmd schwab-login` (browser login, paste the returned address); the launcher offers it when needed. The token lives only in Windows Credential Manager (`com.tradedesk.local.schwab/oauth_token`, the same entry TradeDesk's Python tools use), read and written through `runtime\desk\bin\TradeDesk.CredStore.exe`. Schwab rules: the access token lasts 30 minutes and the desk renews it automatically (before expiry and on any 401); the refresh token lasts 7 days, after which Schwab requires the browser login again.

Data: streamer (LEVELONE_EQUITIES bid/ask/last/sizes/volume and CHART_EQUITY one-minute bars) using the address from `userPreference`; if the streamer is not available the desk polls quotes every 2 s. REST: quotes, minute/daily price history (chart history), option chains, instrument search. Level 1 has no per-trade size or aggressor, so stocks get candles, quotes, volume, alerts, scanner and gamma, but not footprint/delta/depth. Market data only: no account, order or trading endpoint is used.

## Alerts

Server-side rules (price cross, aggressive order size, order-flow signal, rolling delta, rolling volume, stacked imbalance), evaluated every 250 ms on the server so they fire with no chart open; toast + sound + system notification. Stored in `runtime/desk/alerts.json`, fired log in `alerts-log.ndjson`.

## Journal

Imports an executions CSV you export from your platform (column names detected: time, symbol, side, quantity, price, commission, account, status). Flat-to-flat round trips per symbol/account (reversals split), statistics, equity curve, P&L by hour, executions on charts. Stored in `runtime/desk/journal.json`. Read-only analysis of your file.
