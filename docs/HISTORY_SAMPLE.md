# Owned history: reviewed chart sample and preserved archives

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. A separately approved other-device/offline backup and independent review remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The new manual auth target is `com.tradedesk.local.schwab` / `oauth_token` in source code only. No entry/client/redirect/scope/secret was read, created, copied or configured; no fallback to the old Credential Manager namespace remains. `engine/schwab_auth.py` builds only explicit auth plans/forms and refuses execution. Existing saved Schwab export remains offline. Provider use is blocked until separately approved new-app credential/app setup, reviewed renewal IO and action-time authorization; the helper is not a completed live OAuth integration.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

## Reviewed chart intake

The only futures historical chart intake remains UTC 2026-09-23 22:00 inclusive through September 24 20:00 exclusive. Each exact NQZ6/ESZ6 contract has 390 Databento cash observations and 1320 Rithmic overnight/cash observations. All 390 common OHLCV minutes per contract match; providers stay separate. Databento has 930 unobserved requested minutes per contract, Rithmic zero; neither establishes CME session completeness or candle finality. Three thousand four hundred twenty bars and twelve sample files live under runtime/history-sample, with store/raw/dataset hashes and complete conversion/CSV/DBN lineage. Export validates retained contract/provider/schema/interval/units, original-row OHLCV, exact four pairs, recomputed coverage/overlap/conflicts and the mandatory raw set before writing. Missing/duplicate/swapped lineage or malformed metadata fails without replacing existing exports.

Price is in index points, volume in contracts, bar x is UTC minute start. Rithmic receipt metadata remains separate; Databento imported_at is import lineage. Navigation's minute+60-second clock is artificial, not observed completion/receipt. Session/RTH/options/aggressor truth is withheld. No native trade, footprint, depth or MBO replay is enabled. The Databento normalized trade ledger contains NQH6/M6/U6, not NQZ6/ESZ6; other expiries are never substituted. Preserving Rithmic MBO/depth does not change chart capabilities.

## Archive scope, counts and provenance

V2 selected data scopes are historical/, forward_capture/ including archive/backup variants, front_month/ and menthorq/; V3 scope is data/trades/. All eligible DBN, CSV/GZ, structured JSON/JSONL and populated SQLite files in these scopes were preserved (6325 entries, zero validation refusals). Typed options/GEX/research stores preserve derived results; raw/conversion/receipt/selection metadata preserves lineage across GLBX.MDP3, EQUS.MINI, OPRA.PILLAR and XNAS.ITCH. Private journal/general report trees, configuration, credential material, logs, empty placeholders and coordination files were not copied; this is not all-directory preservation. No whole source/environment copy or symlink was made.

| Selected current store/table | Preserved rows |
|---|---:|
| Databento historical_bars | 4559926 |
| Databento ticks / imports | 32520298 / 118 |
| Rithmic rithmic_ticks | 52586492 |
| Rithmic rithmic_bars | 219039 |
| Rithmic rithmic_mbo_events | 81115096 |
| Current book_depth_levels | 29675550 |
| Archived book_depth_levels | 96034050 |
| V3 NQZ6 CSV | 126 |

Snapshots/evidence variants are separate entries, not added to these current-store totals. Counts describe stored observations only, not exchange completeness/finality/order reconstruction, lossless shutdown or actual entitlements. No Databento MBO was invented. Raw DBN file bytes/hashes are preserved; this milestone does not independently decode every DBN or certify supplied conversion assertions.

The completed archive manifest SHA-256 is `2761e94114c0d49eb6d9c8652e00786c5bb93a6e25b2bc7a52cdaa3f119f0218`. Backup has identical manifest and object hashes. Source main/WAL byte hashes were checked before/after each extraction; snapshots were produced by the WAL-aware backup API from read-only transactions, quick_check=ok and matching all table counts. Every backup object was copied independently, hash-checked and reopened for SQLite counts; original archives were not changed/checkpointed/repaired. Exact commit bytes/tree inventories and selected source/schema/formula/planning blobs are retained as inert CAS objects. This is not complete Git history or preservation of every old application/config file.

Owned fixtures/options/Schwab captures, layouts and installed trusted tool files (29 entries) are also retained. Environments, host bundles, screenshots and logs are not copied as market archives. Source paths in provenance never authorize a filesystem fallback. No bulk archive is automatically discovered by the hub; future intake needs its own contract/units/time/finality/conflict validation and review.

## Run, recovery and stopping boundary

```powershell
py -B scripts/import_history_sample.py --export-only
py -B scripts/capture_schwab.py --export-only
npm.cmd run build
npm.cmd start
py -B scripts/verify_preservation.py --backup C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03
```

RUNBOOK.md contains verification/restore keys and overwrite refusal. Regression evidence is 126 Python tests, 26 JS tests, typecheck/build, recorded-fixture verification, eight guarded Edge checks and guarded actual restore/reopen acceptance. Backup/primary are both on C:; obtain a separately approved other-device/offline copy and independent review before any deletion decision. Legacy sources remain intact. Reverting code hides/removes capabilities while preserving data; no automatic archive/source deletion, task restoration or provider repair exists.

Auth is not migrated/configured. No old helper/config/venv is required for offline startup/export; optional packages must be independently installed. New manual auth reads would target only the new software namespace after a separately approved setup/action; the AuthPlan helper cannot execute OAuth. Client/redirect/scopes, secret/grant/token persistence and renewal IO require bounded approval/review. No credentials were read or copied in this milestone. Await the requested Rithmic SDK email, then evaluate the preferred Phidias integration and licensed data-only boundaries. Stop for today; no live/full-CME/session/depth acceptance or deletion readiness is implied.
