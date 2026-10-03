# Finite market-data capture and offline chart loading

The manual script captures QQQ/SPY quote, equity-minute history and options in at most six GETs, then exits. Existing Credential Manager access token is read only in memory; missing/expired auth stops. No refresh, credential migration, startup service, subscription or provider import in the hub/browser. The existing isolated interpreter supplies keyring; no V2 application worker is started.

```powershell
& 'C:\Users\doubl\Projects\TTD-V2\.venv\Scripts\python.exe' -B scripts/capture_schwab.py
py -B scripts/capture_schwab.py --export-only
npm.cmd start
```

The second command works without authentication/network and reopens the saved SQLite snapshot read-only. Select the Recorded Schwab capture QQQ/SPY dataset in the offline desk; replay cursor spans all accepted observations including extended hours. This is recorded REST-observation browsing, not a live desk. No existing fixtures or options datasets are replaced.

## Persistence and limits

One repository-local Schwab OS lifetime lock coordinates with cooperating new-app stores before credentials/calls. SQLite WAL/FULL transaction stores an ordered complete six-response snapshot separately from replaceable quote/options latest state. No quote is a trade event. A capture hash over normalized semantic responses/window provides exact-response idempotency; receipt-only changes do not duplicate a capture, including a quote whose source time is explicitly a receipt fallback without provider quote/trade time. Duplicate retries preserve the original capture and latest lineage; they do not reapply old state. Newly committed observations update latest only by nondecreasing receipt time, with equal times following commit order. Changed prices/payloads create a distinct observation. This is snapshot identity, not invented provider trade identity. Capture source/receipt/availability and native unknown metadata are retained. An injected failed commit leaves no partial snapshot/latest state and retries safely.

Limits are 16 unique captures, 8 MiB normalized JSON per capture, existing response/row/window limits; exceeding caps fails without deleting old data. No retention daemon. All six responses are fetched/validated before opening a writer. Quotes/options require their matching symbol and row kind; history remains bar_open with unknown completion. Accepted interval requires start <= candle start and candle end <= end; excluded provider rows are counted. Extended-hours candles are retained. Provider response sizes/metadata are normalized, raw HTTP bodies/errors/credentials are not stored.

Export reads the committed SQLite snapshot via mode=ro/query_only, verifies canonical semantic identity and validates its full normalized shape/window, closes it and atomically writes each derived chart file. A pair is not a single filesystem transaction; an interrupted second export can leave one valid chart and can be repaired offline with --export-only. A duplicate minute or malformed export fails visibly; the hub contains a corrupt derived capture without breaking original fixtures. Offline export/reopening, duplicate-response retry, rollback, capacity and ownership tests are synthetic; actual disconnected browser acceptance uses the six real Saturday responses.

## Truth boundaries

Candle x is provider minute start; ordered replay availability is receipt time. All candles visibly retain unverified completion, regardless of age. Session/RTH levels and options overlays are withheld for these datasets. Stored options preserve source/native Greek/OI timestamps with OI effective date/exact expiry unknown; no full-map selection/independent Greeks/projection truth is created.

Gap annotations use only the verified 2026 cash-reference windows to identify interruptions between observed minutes inside the same open cash span. Calendar does not trim capture or define extended/futures sessions. Holiday/early-close/unsupported windows outside that scope are unknown and not counted as missing open-market minutes. Boundary/session coverage remains unknown. Complete overnight futures/CME calendars and continuous equity extended hours are not established by this feature.

Actual acceptance: capture 0268a8c4d21559fe8da079a8d9d642cc6f22a303b30ed7c936c061c2985e84f6 contains 1603 QQQ / 1480 SPY minute observations after 428/418 out-of-request exclusions; each reaches Friday 18:59 Central start. SQLite quick_check=ok after close. New-app chart loads/reloads them with outbound browser requests blocked and matching durable OHLCV. Source/receipt, stale quotes, gaps and finality remain distinct. Streaming, full sessions, durable live ticks, actual reconnect and persistent auth remain untested.

## Independent review corrections

A duplicate identity is accepted only after verifying stored semantic content/hash and equality to incoming semantic content. Mutated OHLC under an old identity, or a hash-consistent invalid interval, is refused before export. Identity omits receipt-derived fields intentionally; it is integrity/consistency over semantic content, not signed provider or independent receipt authentication. Existing actual archive was not migrated or rewritten.

REST metadata is required by dataset contract and Replay before rendering. REST provenance independently withholds session truth even if bar metadata is damaged; a failed source leaves the prior chart intact. Four offline review negatives and actual archive preservation passed; independent re-review remains next.
