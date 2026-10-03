# TradeDesk

Current Schwab-only work supersedes the earlier SDK-email stop: owned native-Windows bootstrap/manual renewal is implemented and mocked-tested; real credentials/OAuth/provider execution remains pending action-time approval. Exact owned targets and handoff are in RUNBOOK and docs/SCHWAB_CONNECTION.md. No keyring/legacy environment is needed. User-attested separate-drive backup was not independently inspected here and does not authorize deletion.

Windows offline NQ/ES/QQQ/SPY chart/replay desk with independently installed local tools and owned recorded data.

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. A separately approved other-device/offline backup and independent review remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The new manual auth target is `com.tradedesk.local.schwab` / `oauth_token` in source code only. No entry/client/redirect/scope/secret was read, created, copied or configured; no fallback to the old Credential Manager namespace remains. `engine/schwab_auth.py` builds only explicit auth plans/forms and refuses execution. Existing saved Schwab export remains offline. Provider use is blocked until separately approved new-app credential/app setup, reviewed renewal IO and action-time authorization; the helper is not a completed live OAuth integration.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

Start: `npm.cmd start`, then http://127.0.0.1:8740. Build and recovery instructions are in RUNBOOK.md. PROJECT.md defines the approved boundaries; STATUS.md records checks; DECISIONS.md records provenance; docs/HISTORY_SAMPLE.md separates preserved archives from chart intake. Saved chart/export paths require no authentication.
