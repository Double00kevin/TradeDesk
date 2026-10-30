# Alpaca equities trade feed — October 30, 2026

Branch `claude/alpaca-equities-feed-4d785d` (worktree; the live checkout untouched). Decision behind it (Kevin, October 30): stocks are half the product, and Schwab's Trader API publishes no trade-by-trade stock data ([research](2026-10-30-us-equities-trade-data-research.md)), so Alpaca Market Data becomes the second stock source. Basic plan at $0 (IEX feed, 30 symbols) now; Algo Trader Plus ($99/month, **Kevin's purchase decision, not made**) switches the same adapter to the consolidated tape by one setting. **High-risk class** (market-data correctness, recorder): not merged by Claude; Kevin makes the deployment decision.

## Visible outcome

- A new source chip **Alpaca** beside Rithmic and Schwab; the instrument picker lists "Stocks / ETFs trades (Alpaca)" (exchange US); Connection & recording has an Alpaca toggle and the feed select (`iex` Basic / `sip` Algo Trader Plus).
- An Alpaca market (`alpaca|US:SPY`) is a **trades** market: time & sales rows with price, size, exchange, conditions and an **inferred** side; footprint, delta, VWAP from traded volume, volume profile and the sweep signal run on it through the unchanged trade path; the chart badge says `LIVE · ALPACA · SIDE INFERRED`; Session stats has an "Aggressor side" row ("INFERRED by the quote rule …"); the capability matrix says footprint/delta/sweep are **limited** (inferred side) and iceberg (needs market by order and order ids) and absorption (needs depth) are **disabled** with those reasons.
- Keys: `TradeDesk.cmd alpaca-keys` (Kevin; hidden input; Windows Credential Manager `com.tradedesk.local.alpaca/api_keys`); `--status`, `--forget`. The desk connects at start once keys are saved; without them the source stays stopped with "keys needed".
- The read-only snapshot API serves Alpaca markets with `capabilities.side: inferred-quote-rule` and `sideBasis` on price, session, bars and footprint.

## Changes

| Area | Files | What |
|---|---|---|
| Reference | `docs/ALPACA_MARKET_DATA_REFERENCE.md` | Official docs only (12 pages, read 2026-10-30 in Kevin's Chrome), each fact with its page: plans and limits, auth, stream URL/channels/schemas/errors, historical endpoints and rate-limit headers, the FAQ bar-aggregation table per condition and tape; TradeDesk's own rules marked as such. |
| Adapter | `server/desk/alpaca.mjs` (new) | Keys bundle; `rfc3339Us`; `conditionClass` (the FAQ table); `inferSide` (quote rule); `tradeLine` (T/TC with fields 15–18: raw codes, exchange, tape, side basis); `QuoteRing`; `AlpacaApi` (plan cap per minute, `X-RateLimit-*`, 429 wait + one retry, 401/403 → keys-rejected / feed-not-in-plan); `AlpacaStream` (connected → auth message → authenticated; one subscribe in flight, confirmed by the `subscription` list or refused by 405/409/400); `AlpacaSource` (same interface as the Schwab source; quotes → `BB` in shares; trades → `T`/`TC`, prints that update neither price nor volume counted not emitted; bar `b` → cross-check + `MB`; `c`/`x` → `TR`/`TX` by `<exchange>:<id>` with corrected-id aliasing; `sub`/`unsub`/`trades`/`bars`/`ref`/`exchanges`; back-fill paged with the window's quotes, end capped at now; reconnect with back-off → `connected / resubscribed`; stall watch by a REST probe; `SCAP` facts); `alpacaAdapter` (adapter API 1 declaration, id `alpaca`). |
| Capabilities | `src/core/capabilities.mjs` | `ALPACA_EQUITY` row (trades yes; side conditional — the rule named; quotes yes; depth/mbo/orderIds no; sequence conditional (trade ids, no sequence — stated instead of "yes": Alpaca has no sequence or gap contract); tradeHistory/barHistory/conditions/corrections yes; greeksOI no; realtime per feed; entitlement per plan; session conditional) and `alpacaObserved` (feed/plan → realtime and entitlement; a 405 refusal → entitlement no for that symbol; per-symbol inference counts in the side reason). `declareSourceCapabilities` keeps `alpaca` built-in. |
| Desk service | `server/desk/service.mjs`, `adapters.mjs`, `rule-sources.mjs`, `market.mjs` | Alpaca registered as a built-in adapter (`RESERVED_SOURCES` + `alpaca`; `LINE_TYPES` + `LP`, `MB`); `settings.alpaca { enabled, feed }` (default on, `iex`), `configure` at start, auto-connect when `ready()` (keys saved), settings patch (feed change reconnects on the new path; enable/disable); `SIDE_BASIS` / `sideBasisOf` and `Market.sideBasis` (set per source, replays carry the recorded source's); `CORRECTION_SUPPORT.alpaca`; `sideBasis` on the snapshot message and the status markets. |
| Snapshot API | `server/desk/snapshot.mjs`, `docs/SNAPSHOT_API.md` | `sideBasisCode`; `capabilities.side` in discovery; `sideBasis` on `price.last`, `session` (+ `unknownSideMeaning` for an inferred side), `bars.coverage` (+ `capability` text), `footprint.coverage`. Alpaca markets are not quote-only. |
| Browser | `src/desk/store.ts`, `main.ts`, `panels/misc-panels.ts`, `panels/chart-panel.ts`, `panels/market-panel.ts`, `panel-host.ts`, `context.ts`, `instrument-info.ts`, `src/core/source-status.mjs` | Alpaca chip (keys needed / rejected / feed not in plan); Session stats "Aggressor side"; badges; picker exchange US; `observedFor` passes the Alpaca facts to the capability matrix; `realtimeTag` IEX/SIP/DLY; stop-cause words for the Alpaca reasons; `sideBasisText`. |
| Keys | `scripts/desk/alpaca-keys.mjs` (new), `scripts/desk/TradeDesk.ps1`, `RUNBOOK.md` | `TradeDesk.cmd alpaca-keys` (save / `--status` / `--forget`), modelled on `schwab-login.mjs`. |
| Docs | `docs/LIVE_PROTOCOL.md` (Alpaca section, side provenance), `docs/PROVIDER_ADAPTERS.md` (sources table), `docs/ADAPTERS.md`, `docs/REFERENCE.md` (capability column), `PROJECT.md` (F20.01–F20.05 under Foundation; V1 note), `STATUS.md` (one bullet) | |
| Tests | `tests/desk-alpaca.test.mjs` (new, 17) | Below. |

## Checks actually run (offline; synthetic; not acceptance)

All on the branch head in the worktree, one suite at a time (the desk was running on this PC; nothing touched the live checkout; the "real hub" supervision suite was not run):

| Check | Result |
|---|---|
| `node --test tests/desk-alpaca.test.mjs` | **20/20** after the review fixes (17/17 on the first head; the three added: unanswered subscribe + one connect at a time on a feed change, the seam side reuse, the abort on stop; the desk-level test also proves a failed back-fill reads as failed) — keys bundle; RFC-3339 ns → µs on the docs' timestamps; the FAQ condition table (odd lot, `@ 4 I`, `B` per tape, `M`/`Q`, blank + `7`, unknown code); the quote rule hand-worked (at/above ask, at/below bid, inside, no quote, 30 s + 1 µs stale vs exactly 30 s, quote after trade, crossed, locked at/above/below, one-sided); the docs' trade example → `TC` with `@,I`, id `D:96921`, fields 15–18; quote lots → shares; the SPY bar; `QuoteRing`; capability facts and feature states (footprint/delta/sweep limited, iceberg/absorption/DOM/gamma disabled with the reasons, iex vs sip, 405, per-symbol counts, replay recorded, reserved id); stream against the stand-in (auth, subscribe confirmation, BB, T/TC with the side, official close not a print + log, correction naming the original id, cancel through the corrected id, bar cross-check 357/4 vs 400/5 logged + MB, facts, unsub, unsupported op); 405 symbol limit (ACK false, SE, facts, others unaffected); back-fill (quotes first, two trade pages, side per row, odd lot TC, stale, official close not counted, row after now dropped, end = now, HTE 0; failure → HTE 7); bars (1Min/1Day, BAR fields, BARE 7); REST limiter (429 → wait for reset + retry, plan cap, 403 subscription text → feed-not-in-plan); reconnect (reconnecting → connected resubscribed; the new session subscribes when the desk re-sends); refusals (402 no retry, 409 sip, no keys → keys-needed, not ready, send false); stall watch (quiet market no, newer REST quote yes); **adapter conformance PASS** (`checkAdapter`, real time, history + bars + SE + MB); the real DeskService (built-in registered adapter, auto-connect on saved keys, tape sides 1/−1/0, buy 100 / sell 40 / volume 147, BBO in shares, status/snapshot `sideBasis`, discovery and the market context of the read-only snapshot, feed setting → reconnect on `/v2/sip`, disable → stopped); line checker over a stream run. |
| `desk-residuals-adapters` 5/5 · `desk-snapshot-read-model` 11/11 · `desk-snapshot-route` 4/4 · `desk-schwab-capabilities` 11/11 · `desk-reference-step10a` 10/10 · `desk-shutdown-outcome` 6/6 · `desk-rules-inputs-final` 11/11 · `desk-schwab` 5/5 · `desk-residuals-panels` 7/7 · `desk-residuals-workspace` 10/10 | green (rerun after the review fixes) |
| `npm run typecheck` · `npm run build` | pass (a `node_modules` junction to the main checkout was created in the worktree for the build; git-ignored) |
| `scripts/ci/check-doc-links.mjs` | 0 broken |
| CI on the head commit, independent review | reported in the PR |

## Independent review (October 30, head 8669f72) and what changed

A fresh reviewer (no author reasoning) found one blocker and ten should-fix items; all are addressed in the second commit:

| # | Finding | Fix |
|---|---|---|
| 1 (blocker) | A failed back-fill ended with `HTE 7`, which the engine reads as "no data, not a failure": the history read as complete over a gap. | `HTE 1` / `BARE 1` on a failure or an abort (`RP.failed`); 7 only for an empty window. Desk-level test asserts `historyState === 'failed'` and the snapshot's `history.failed`. |
| 2 | `QuoteRing.at` scanned linearly: 1.4 s synchronous per 10,000-trade page against 200k quotes. | Binary search. |
| 3 | The back-fill fetched up to 20 quote pages from the window start for the whole window (incomplete side coverage of long windows, memory per symbol, and over the desk's 300 s timeout at a 30-symbol start). | Quotes per trade page (the page's own window, at most 3 pages, discarded after the page); limits stated in LIVE_PROTOCOL; `quoteWindowsCut` counted in the facts. |
| 4 | Live and history sides of the same print could differ (different quotes), so the merge (time, price, side) counted it twice at the reconnect seam. | The side emitted live is remembered by trade id (last 200,000) and reused for the back-fill row (`same-as-live-print`). Codex's P1 (same seam): the merge now registers back-filled rows' trade ids at their tape indexes (`Market.registerHistoryIds`, both merge paths) and applies corrections that arrived before the back-fill late, so a cancel of a recovered print changes the tape. |
| 5 | Two live streams after a feed change while a retry was pending, or stop/start races. | A connect generation: a connect that resolves after a newer one, a stop or a feed change is closed and ignored; data and close callbacks are accepted from the current stream only; timers cleared in `configure`/`start`/`stop`. |
| 6 | `delayed_sip` back-fill and bars could not work (no such REST feed). | `delayed_sip` removed from the feeds and the settings select. |
| 7, 8 | An unanswered subscribe hung the queue; a closed stream left promises pending and reported spurious refusals. | 10 s answer timeout; pending requests settled on close; a code-0 result is "subscribed when the stream is back" (ACK true, logged once), not a refusal. |
| 9 | The live quote ring held 64 quotes (milliseconds on a busy SIP symbol). | Kept for the side rule's quote age (30 s) with a 4,096 cap. |
| 10 | The feed was not recorded. | The REF description names the feed (`SPY (Alpaca iex)`, recorded on every subscription); a feed change is logged with the limit that the tape keeps the earlier feed's prints until a restart. |
| 11–13 | Binary frames, back-fill after stop, corrected conditions. | `binaryType = 'arraybuffer'`; history and bars abort on stop or feed change (`HTE`/`BARE` 1); a correction into a print the tape must not count becomes a cancel (`TX`). |
| 14 | Doc nits. | LIVE_PROTOCOL's TX/TR row names Alpaca; the snapshot JSDoc placement; Session stats labels Alpaca minute volume "IEX exchange only" / "consolidated". |

## Not done / limits

- **No live check.** No Alpaca keys are stored on this PC and Claude never asks for or types them. The live, read-only check against the paper-account keys (from the worktree against the data endpoints; nothing against the live checkout) runs after Kevin stores them with `TradeDesk.cmd alpaca-keys` — it needs market hours for prints (IEX only on Basic). Until then every number above is synthetic.
- **Side is inferred.** The quote rule is an approximation (documented, labelled). Inside-the-spread prints stay unknown; on `iex` the quote is IEX's own quote, not the NBBO, so the inference is weaker than on `sip`. The per-symbol inference counts are in the source facts (Instrument details → capability "Aggressor side").
- **Desk bars ≠ provider bars** by design: odd lots and other price-not-updating conditions are condition trades that the desk setting may include in volume and price; the provider minute bar is a logged cross-check only. A bar-check disagreement is expected whenever the desk missed a print (reconnect) — the back-fill fills it.
- **Sub-penny prints** are placed on the cent grid by the market (INC tick 0.01); **quote sizes** are round lots × 100 (a security with another round lot is overstated).
- **Capability "sequence" is `conditional`, not `yes`** as the brief said: Alpaca has trade ids but no sequence number or gap contract; the desk back-fills after a reconnect. Stated rather than claimed.
- **Back-fill scale:** 3 quote pages per trade page; a very busy consolidated-tape symbol can exceed them (later trades of that page get an unknown side, counted as `quoteWindowsCut`); a Basic-plan start with 30 busy symbols runs several minutes on 200 requests a minute and the desk's 300 s history timeout can abandon the slow ones (merged as far as they got, marked failed).
- **The 30-symbol limit** counts whatever Alpaca counts (the docs say "30 symbols"; whether trades + quotes + bars of one symbol count once is not stated): the server's 405 is the fact, shown per symbol.
- Trading status / LULD / imbalance channels are not subscribed (a halt is silence). `updatedBars` and `dailyBars` are not used.
- PROJECT rows F20.01–F20.05 join the Complete count at merge (none accepted; the 220 figure in STATUS grows by 5 then).

## Desk checklist (after Kevin stores keys; one job at a time; never during a live acceptance run)

1. `.\TradeDesk.cmd alpaca-keys --status` → `ok`.
2. From a worktree at the merged commit, with the hub of that worktree on another port (never the live checkout): watch `alpaca|US:SPY` during RTH; the Alpaca chip reads connected `alpaca-stream iex (Basic …)`; tape rows arrive with sides; Session stats "Aggressor side: INFERRED …"; Instrument details → capabilities: footprint limited, iceberg/absorption disabled with the reasons.
3. `GET /api/desk/snapshot?market=alpaca%7CUS%3ASPY` from plain PowerShell: `capabilities.side` = `inferred-quote-rule`, session buy/sell/unknown and `sideBasis` present.
4. Watch a 31st symbol on Basic → that market's subscription says "symbol limit exceeded (Alpaca Basic plan: 30 symbols)"; the others keep flowing.
5. Pull the network cable for 10 s (or close the stream) → chip "reconnecting", then "connected"; the tape gap is back-filled (`HTO reconnect` in the recording).
6. Set the feed to `sip` on the Basic plan → chip "feed not in plan" (409); set it back to `iex` and enable → connected.

## Needs Kevin

- Store the keys (`TradeDesk.cmd alpaca-keys`); the live check follows.
- The Algo Trader Plus decision ($99/month): the feed setting is the only change.
- The wave-level deployment decision for this high-risk change (after CI and the independent review on the final head).
