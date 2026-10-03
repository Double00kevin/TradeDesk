# Decisions and provenance

Current Schwab-only work supersedes the earlier SDK-email stop: owned native-Windows bootstrap/manual renewal is implemented and mocked-tested; real credentials/OAuth/provider execution remains pending action-time approval. Auth persistence now uses one coherent owned oauth_token bundle; all consumers enforce binding and hidden prompts fail closed. Exact owned target and handoff are in RUNBOOK and docs/SCHWAB_CONNECTION.md. No keyring/legacy environment is needed. User-attested separate-drive backup was not independently inspected here and does not authorize deletion.

- Independent local Git repository at C:\Users\doubl\Projects\TradeDesk. V2/V3 stay in place; no remotes or cutover.
- Pin V2 source to 54bfd8178b4249c6d47d4638c5d31fa783601bdc and V3 source to 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4 (rechecked before implementation).
- package-lock.json derives exact existing package entries, resolved URLs and integrity hashes from V2's lockfile; new-project root metadata/direct pins changed and unused root @types/node/undici-types entries were removed. New npm ci installs from cached archives rather than copying an environment. No vulnerability audit was performed.
- Plain TypeScript/Vite + Lightweight Charts 5.2.0. Pin TypeScript 5.9.3 and Vite 8.0.14 from installed V2 dependency versions; package-lock records transitive versions/integrities. Node baseline 22.16.0.
- The offline hub uses Node standard-library HTTP/file APIs to avoid adding Python/web dependencies. This does not decide the later Python/FastAPI engine architecture.
- Adapt only V2 frontend/chart/chart-host.ts candle/series ownership and disposal patterns into src/chart-host.ts. Rebuild the narrow wrapper; do not copy its label/indicator/workspace dependencies or monolithic chart-page/runner.
- Adapt V2 frontend/indicators/sma.ts arithmetic into src/math.mjs; independently verify explicit expected values. Aggregation/gap logic and replay orchestration are new.
- Adopt V3 named-state/widget lifecycle concepts, not its static registry or conflated every-update path. This phase copies no V3 runtime feed code.
- Recovery uses one normalized historical fixture from a read-only SQLite transaction. Do not copy/checkpoint/initialize an active source database or claim whole-history recovery.
- Recorded fixtures reside under runtime/fixtures; provenance includes source path/table/commit, selection, extraction timestamp and normalized-row hash. Synthetic fixtures are clearly labelled.
- Local catalog manifests declare API version, independent bundle, settings and delivery contract. Refresh loads content-hashed bundles. Trusted same-origin JavaScript is not sandboxed; not a public marketplace.
- Latest replay state is replaceable. Ordered replay bars carry sequence and epoch; seek resets epoch and clients rebuild from history/state. These are minute-bar events, not original trade events.
- Runtime lives in this new repository, never the old TradeDesk log directory. No provider dependencies, login commands or live launch flags exist.

Later: external data/AI permission, budgets/retention, live owner handoff and complete-session acceptance still require decisions and authorization.

## Phase 3 offline implementation

Preserved baseline 420e3caa1e8343294df7402c1bd4da90275056e0 and pre-existing Phase 3 extractor/analytics/tests. Extended the narrow existing chart owner and mounted independent Replay instances; retained dynamic trusted tool catalog unchanged. No package/dependency or chart-library change.

Adapted pure GEX/cumulative-strike and approximate profile rules from V2 src/trade_desk/levels/options_levels.py, levels/engine.py and dashboard/volume_profile.py at the pinned source commit; no provider/application imports. Projection investigation inspected levels/ratio_builder.py, dashboard/level_inputs.py and scripts/capture_options_levels.py read-only. Builder uses saved signal/trade quotes; capture records options computation spot separately. Read-only normalized snapshot checks establish all 24 ratios against qqq_spot/nq_last or spy_spot/es_last. Precise quote timestamps/freshness are unknown; no actual one-tick gate claimed.

Latest state remains replaceable; ordered minute-bar sourceTime now means completed minute availability. Bar x coordinates stay at start. Withheld linked history has zero visible bars and no options. Source generation protects pending source loads; failed sources retain honest previous identity. Drawings belong to chart/dataset; chart-local pointer/click listeners and every series are disposed. Saved current/named layouts and installed bundles stay under ignored runtime.

## Phase 4 offline boundary and recovery

The adapter boundary accepts explicitly injected OfflineTransport test doubles and synthetic credential markers only. Provider-shaped mappings and actual async-rithmic 1.6.6 TickerPlant/HistoryPlant request/callback wiring are tested with mocked IO. Live connect/login/background tasks are permanently disabled; no credential loader exists. Rithmic is ticker/history only, following V3 client.py isolation/terminal/redaction principles at 6be0e858; unsupported candles/depth remain false. Schwab market-data/options seams are explicit; no account/order/PnL interfaces. Transport errors expose allowlisted codes, never raw payload/error traces.

Python standard-library SQLite (WAL, synchronous FULL) stores ordered events separately from per-kind replaceable latest state, gaps, checkpoint and health. A bounded in-memory queue is not a durable acknowledgement; commit is. Same ID within explicit provider/session/instrument/kind namespace deduplicates exact semantic retransmissions. Different payloads enter an audit channel with stable fingerprints, excluded from trade totals/latest replay. ID-less events are preserved, including identical values; uncertain overlap is flagged. Explicit finalized bars/corrections become available at max(receipt, source, close); revisions are separate from trades. Unknown aggressor stays unknown. Negative wall latency is unknown/clock skew, never a performance claim.

OS lifetime byte locks use one repository-local runtime/phase4/ownership namespace across stores and trials. SQLite owner rows are advisory, so process exit and owned backup recovery need no process metadata. This coordinates only cooperating new-app processes; legacy owners stay unknown. Restart expands to the oldest unresolved gap within caller bounds. Unresolved gaps prevent complete startup; sequence-covered still leaves source completeness unknown. No automatic contract roll or deletion.

Pure map selection follows V2 data/options_map_window.py and option_universe.py at 54bfd8178: full_45d_80 chart, near2_40 research, near2_10_legacy lineage. NY date-only inclusive 45 calendar days, eligibility before expiry/strike caps, nearest distinct strikes with lower tie. Input lineage/definitions are preserved, requested selection cannot widen observed coverage. Current saved full maps have aggregate rows but no retained normalized contracts; raw recomputation cannot be claimed. Existing saved quote denominator differs from computation spot; exact quote times/OI dates unknown. No one-tick accuracy or expiry midnight-UTC assumption.

## Schwab bounded REST preparation

Add a separate finite market-data REST boundary rather than weakening offline transport guards. Only original Credential Manager access token is read in memory for the manual probe; no credential loader enters hub/recorder, no .env/token migration or automatic refresh. Expired auth pauses dependent provider work. REST observations retain unknown finality and source/receipt distinctions; equity extended history is explicitly requested and never clipped by the prep cash calendar. Saturday responses, when authorized auth becomes available, cannot establish streaming/full-session acceptance. Runtime evidence holds sanitized summaries only.

## Owned bounded-history independence

- Store a bounded new-project SQLite sample with original rows, hashed chart bodies and manifest; preserve matching two daily DBN/CSV/conversion files only. No whole archive/environment copy or legacy runtime fallback.
- Keep providers/contracts separate, report equal and conflicting overlap with exact values, count requested-window unobserved minutes without inventing CME closures/completeness.
- Bar persistence is archival observation, never completion. Use an explicitly artificial minute replay navigation clock; original Rithmic received_at and Databento import lineage remain separate metadata. Withhold session/options truth and aggressor/depth inference.
- Ordinary verification uses independent Python/Node/Edge. Source audits require explicit paths; SDK checks are optional with independent installation. Prior source comparisons/provenance remain historical.
- Existing manual Schwab Credential Manager namespace is retained without access/migration. New credential lifecycle/helper preservation and full archive/source preservation remain deletion blockers requiring separately bounded authorization.

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. A separately approved other-device/offline backup and independent review remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The new manual auth target is `com.tradedesk.local.schwab` / `oauth_token` in source code only. No entry/client/redirect/scope/secret was read, created, copied or configured; no fallback to the old Credential Manager namespace remains. `engine/schwab_auth.py` builds only explicit auth plans/forms and refuses execution. Existing saved Schwab export remains offline. Provider use is blocked until separately approved new-app credential/app setup, reviewed renewal IO and action-time authorization; the helper is not a completed live OAuth integration.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

### Preservation decisions and remaining boundaries

- Content-addressed byte objects deduplicate exact equal files only. Retain distinct archive/backup variants even if their time envelopes overlap; never infer equal contents or full coverage from envelopes.
- SQLite backup copies the consistent logical main+WAL view. Owned snapshots use standalone journal mode; original main/WAL bytes were never checkpointed/repaired. Existing WAL rows participate in source counts. Physical SHM/WAL coordination files need not be runtime dependencies.
- Preserve GLBX.MDP3, EQUS.MINI, OPRA.PILLAR and XNAS.ITCH raw/converted artifacts and typed historical, bars, ticks, history cross-check, depth/MBO, options and research stores. V3 preservation contains its actual 126-row NQZ6 trade CSV; no depth history is invented for V3.
- Three exact original Git commit objects and tree inventories plus 107 selected code/schema/planning occurrences retain provenance: V2 current d71f9bf7eefd9cbde8989f553bcc2e2893722a45, adopted 54bfd8178b4249c6d47d4638c5d31fa783601bdc, V3 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4. They are inert reference objects, not a whole repository, complete Git history or runnable copy of the old apps. Nonselected source/history/private configuration still needs an explicit retention decision before any later deletion.
- No credential/config/log/environment copies. Structured credential keys, credential schemas and serialized credential-key patterns are rejected; known credential locations never enter the data selection. These are bounded screens of typed market archives, not an independently certified detector for arbitrary unlabeled secrets.
- Manual Schwab code targets only the new namespace, with no old-store fallback. No persistent credential entry/config was created. The owned AuthPlan helper intentionally has no execution/default transport/storage; authenticated readiness remains blocked.
- Both recovery directories are on C:. Same-disk byte duplication is a logical restore boundary, not disk/host-loss protection. Review and a separately approved different-device/offline copy remain deletion blockers.
- Stop after today's handoff; await the SDK email. Phidias is preferred for future evaluation; actual SDK/rights/entitlements and live/CME acceptance remain unverified.
