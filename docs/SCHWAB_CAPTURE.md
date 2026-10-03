# Finite market-data capture and offline chart loading

The manual script captures QQQ/SPY quote, equity-minute history and options in at most six GETs, then exits. Current manual code targets the new-app Credential Manager namespace only; no entry was configured/copied/read here, so new capture remains blocked pending approved setup. No refresh, credential migration, startup service, subscription or provider import in the hub/browser. Provider use separately needs independently installed keyring and an approved new-app credential entry; offline export needs neither. No V2 application worker is started.

```powershell
py -B scripts/capture_schwab.py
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

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. A separately approved other-device/offline backup and independent review remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The new manual auth target is `com.tradedesk.local.schwab` / `oauth_token` in source code only. No entry/client/redirect/scope/secret was read, created, copied or configured; no fallback to the old Credential Manager namespace remains. `engine/schwab_auth.py` builds only explicit auth plans/forms and refuses execution. Existing saved Schwab export remains offline. Provider use is blocked until separately approved new-app credential/app setup, reviewed renewal IO and action-time authorization; the helper is not a completed live OAuth integration.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

### Current manual-auth boundary

Historical finite QQQ/SPY REST observations remain saved and exportable without auth. Do not run auth-check or a new capture merely to verify independence. Any new authenticated invocation needs action-time approval and a reviewed bounded setup for registered client/redirect/scopes, new namespace/lifecycle, secret/grant/token persistence and renewal IO. No legacy .env/client config/helper import exists in the new runtime; the owned AuthPlan helper prepares forms but refuses execution. Prior Saturday responses do not prove continuous/market-open/full-session acceptance, Greeks correctness, full-map selection or futures transport. The C: archive/recovery copy includes the normalized saved store and exports, not credentials/raw auth bodies. Stop today while awaiting the SDK email; Phidias is preferred for later evaluation.
