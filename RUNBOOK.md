# Offline operator and developer runbook

## Current documentation stop point - 2026-10-06

[STATUS current stop point](STATUS.md#current-stop-point) owns completed reviewed checkpoints aca9314e38b258a782677299ecfe58f7dedb3ecd and e29764b0834c811a4cdc6a7662d1ce21d6100ce5, bounded acceptance, limitations and next action. Normal operation remains offline/recorded. Actual Rithmic is stopped at719145 awaiting [conformance response](docs/PROVIDER_ADAPTERS.md#rithmic-conformance-correspondence); SDK delivery and technical acceptance are complete. The October 6 14:42 UTC approval covers documentation reconciliation only, without a new commit, push, provider restart or Slice 3/default-route promotion.

> Historical/superseded: the chronological records below preserve original approvals, evidence and pending-review/checkpoint/SDK-wait wording. The linked current stop point supersedes those pending actions. Historical provider acceptance grants no renewed credential/provider authorization; operational commands remain references requiring separate action-time authorization.

<a id="current-operations"></a>
## Workspace Slice 2 - 2026-10-06

Use `/workspace.html` on the existing loopback hub. Add tool panel selects a compatible runtime-installed catalog entry; Refresh tool catalog discovers installed/updated entries without rebuilding the host. Each instance has independent settings, Refresh, Close panel and Return to main. Tools use the designated primary chart regardless of focused comparison. Open diagnostics opens/focuses one read-only saved pipeline/owned-recorder diagnostic panel. Target, Tab with primary, Split panel, Pop out panel and Return windows apply to tools/diagnostics as well as charts/watchlist. Main departure closes owned child windows; external panels restore docked until explicitly reopened. Tool cleanup aborts and disposes subscriptions on close/remount; missing/incompatible tools retain settings and offer Refresh after local repair.

Multi-popout correction: clicking a panel tab or iframe content now synchronizes Panel target for toolbar actions; explicit dropdown selection remains supported. Pop out panel on an already-external panel focuses its existing window, and duplicate pending clicks do not open another. Distinct chart/tool/diagnostics panels may be popped simultaneously; each Return to main/native child close affects its own panel. This is UI selection only: primary tool/data context stays designated. Focused offline regression is `node scripts/browser_workspace_popouts.mjs` (owned loopback 8764/CDP9464, isolated profile and synthetic namespace); it actually closes its own main browser target with three children and verifies docked reopening/named restore. No real provider is started. Rithmic conformance is pending; keep the actual recorder stopped. [Bug/cause/final evidence/review gate](STATUS.md#workspace-slice2).

Current storage key remains `tradedesk.workspace.slice1.v1` and owner lock remains `tradedesk-workspace-slice1-owner` to arbitrate existing pages; payload version 2 migrates supported version 1 identities/settings in memory. Named snapshots use `tradedesk.workspace.named.v1`: enter a 1–48 character name and Save named (replace same name). Saving the same exact name replaces that snapshot; ordinary edits/current autosaves do not change named snapshots. Load named validates the snapshot and chart sources before switching; failed load/write retains the current view and saved bytes. Selection reloads the owner, closes children and restores externals docked. Maximum 32 named snapshots; capacity/quota failures do not remove data. Unsupported/corrupt library bytes are retained and saves/loads fail visibly. No automatic repair/delete/export or cross-port storage migration. Save workspace explicitly replaces invalid current bytes only after recovery; Default arrangement retains panel models/settings.

Import existing desk explicitly replaces only this isolated current workspace and copies current charts/watch/link/drawings/tools; legacy current/named runtime files remain untouched. Legacy named layouts are not bulk migrated. Review current approval/evidence in [STATUS](STATUS.md#workspace-slice2). Browser acceptance: `node scripts/browser_workspace_slice2.mjs` uses a new Edge profile, test-only loopback hub 8763/CDP 9463 and synthetic recorder namespace; it never starts the SDK or uses user Chrome storage. Evidence under ignored `output/playwright/slice2-*`; do not add profiles/screenshots/bundles/runtime recordings to Git. Baseline browser Rithmic regression is synthetic too. Rithmic Start/Stop controls are existing user-operated boundaries, not an instruction to restart.

## Current operational pointer - 2026-10-05 Central

<a id="rithmic-owned-connection"></a>
### Owned Rithmic shared-host connection - bounded live/Stop/reopen accepted

Current disposition - 2026-10-06 02:50 UTC: actual live quotes/forming bars/bounded history/MBO status and user-operated Stop/recorded reopening accepted; checkpoint719145stable,childExit0,SDK cleanup-returned,108recorded bars per contract,zero recorder errors,SQLite read-only reopen/quick_check ok. No recording owner remains in SQLite. Earlier pending-retry/review/Stop wording below is dated history, not an instruction to restart. [Final evidence and limits](STATUS.md#rithmic-integration-package). Two historical gaps,full-session/finality/lossless-depth/rights/fees/provider-confirmed logout remain unverified. Await separately scoped next work; no automatic Slice2/launch.

Status interpretation: top-level cleanup-returned means SDK cleanup calls returned. Nested capture.diagnostic.cleanup describes supervisor-local child/pipe resources; historical unverified was a missing success transition now fixed for future runs as child-exited-and-pipes-closed. Local child cleanup can succeed while SDK cleanup is incomplete; neither means confirmed provider logout. Historical disk evidence is not rewritten. Normal Stop remains workspace Stop Rithmic; browser close does not stop recording. Existing manual commands below are references for a user-decided future run, not a pending action.

Current 01:15 user retry stopped capacity with11336committed observations, successful bounded history and cleanup-returned, incomplete depth. Preserve recording; do not retry until bounded burst fix is independently reviewed. New origin reasons distinguish callback-queue-capacity,ipc-frame-capacity and output-pipe-failure; recorder/container fork plus100ms bounded callback admission preserve existing limits. Rebuild with `powershell -NoProfile -File scripts/rithmic_bridge/build.ps1` after source change; this compiles SDK metadata and runs a separate SDK-free queue-policy test only, never the SDK bridge. [Exact limits/evidence](STATUS.md#rithmic-integration-package). No automatic retry or limit increase.

Cleanup correction at 2026-10-06 01:08 UTC awaits independent re-review. Use workspace Stop for graceful cleanup. Ctrl+C or local fault cleanup now force-terminates only the owned bridge handle with bounded wait, closes unbuffered pipes and attempts ownership release, without writing/flushing to a stalled pipe; SDK flush/logout remains unverified. Normal control writes have a ten-second independent owned-child deadline; fault cleanup five-second wait/two-second reader join and finite SQLite busy timeout avoid unbounded buffered IO or credential-holding cleanup threads. No automatic retry/new user execution has occurred during this correction.

Current failed user attempt at 2026-10-06 00:56 UTC supersedes result-pending wording below. Recording shows partial SDK observations/both bounded histories, then blocked with cleanup unverified. Local pipe-close masking/ownership-release fix awaits independent review; no automatic retry or agent SDK execution. Share the sanitized `Local diagnostic` terminal line and final summary on any later user-decided attempt; it contains allowlisted stage/category/child-launched/known-exit/cleanup fields, never raw exceptions or credentials. Read-only status can include `capture` diagnostics. Never delete advisory owner rows/lock files to recover: OS lifetime lock is authoritative; stale rows can be replaced only after legitimate owner acquisition. [Evidence and limits](STATUS.md#rithmic-integration-package).

Offline review accepted at 2026-10-06 00:46 UTC per parent: reviewer 01a10ea0 / turn 01a10eac accepted all findings (22 focused Python, 10 Node, TypeScript/diff passed; prior 15 synthetic browser checks applicable). At 00:48 user received the consolidated live handoff below; no execution/result reported yet. Pending review wording is superseded; await user-operated run evidence. The delivered Console A alternative is `cmd /c "set TRADEDESK_PORT=8757&&npm start"` on unused 8757, leaving existing8753 intact. Console B is `py -B scripts/rithmic_connection.py start` with RUN and hidden MD prompts. Select NQZ6/ESZ6 Follow live, report state/history/depth, then Stop Rithmic and wait for foreground return. Browser close does not stop capture.

Consolidated operator sequence after independent review (from this repository; choose unused 8757):

```powershell
# Console A: local hub only; leave existing 8753 untouched.
$env:TRADEDESK_PORT='8757'
node server/hub.mjs
# Open http://127.0.0.1:8757/workspace.html

# Console B: disclosure, then user-operated foreground credential handoff.
py -B scripts/rithmic_connection.py plan
py -B scripts/rithmic_connection.py start

# Console C: read-only current status, without SDK/credential access.
Invoke-RestMethod http://127.0.0.1:8757/api/rithmic/state | Select-Object state,reason,sequence,lastReceipt,stale,history,books,gaps,cleanup,capture
```

Select NQZ6/ESZ6 observations and Follow live in the workspace; inspect both contracts, history/depth status and checkpoint. Stop with the workspace **Stop Rithmic** button, wait for Console B to return and check stopped/cleanup status with the read-only command above. Ctrl+C in Console B is the fallback; inspect cleanup rather than assuming it completed. Recorded mode remains available after Stop. Stop Console A with Ctrl+C only when finished with that newly started hub. No command above has been used here to start an SDK session.

Logical job:rithmic-shared-host-recording. Owner:this repository's foreground scripts/rithmic_connection.py process,OS lifetime rithmic lock inherited from existing Store; SDK child managed only by that owner. Data:runtime/rithmic-live/events.sqlite (WAL/checkpoints),snapshot.json and current-owner stop.json; binaries runtime/rithmic-live/bin. No scheduled task/autostart/legacy takeover or deletion. Existing8753/legacy processes untouched; multiple browser windows do not start additional feeds. [Approved package/current checks](STATUS.md#rithmic-integration-package), [contracts/limits](docs/PROVIDER_ADAPTERS.md#rithmic-integration-contract).

Independent offline review accepted; consolidated user-operated handoff delivered, result pending. Offline compiler only: `powershell -File scripts/rithmic_bridge/build.ps1`; SDK-free disclosure: `py -B scripts/rithmic_connection.py plan`. No SDK construction follows plan. Start personally in foreground PowerShell: `py -B scripts/rithmic_connection.py start`; review endpoints/identity/NQZ6+ESZ6/history window, type RUN and enter both host MD credentials through hidden prompts. Nothing goes in browser/arguments/env/config/credential manager; no persistent storage approved. Retained memory strings/SDK logging limitations remain. Existing R | Trader Pro host must have Allow Plugins on; credentials match host MD. No host/account configuration or other-platform shutdown is performed automatically.

Use a fresh owned localhost hub to load new backend/bundles, leaving user's8753 intact:choose a free port (e.g.8757),set `$env:TRADEDESK_PORT='8757'`,then `node server/hub.mjs` in a separate console and open http://127.0.0.1:8757/workspace.html. Default offline start never starts capture. In chart Source select NQZ6/ESZ6 Rithmic observations; Follow live tracks committed data, Recorded freezes for replay; watchlist Add NQ/ES observations exposes selected live sources. Global status reports history counts/errors,depth state,checkpoint,last receipt/staleness and cleanup. Stop Rithmic posts current owner token; wait for foreground return and visible stopped/cleanup status. Ctrl+C in foreground owner is fallback; forced termination remains cleanup-unverified. Stale Stop requests cannot target a subsequent owner. Closing the workspace stops its UI subscription/children, not an independently running recording job; explicit Stop or foreground Ctrl+C owns capture shutdown.

Recorded observations remain selectable when stopped; SQLite retains ordered audit,while snapshot retains bounded display data. Never delete/rotate automatically on2million-event/store/disk cap; visible failure requires a separately scoped retention decision. At most2 transient restarts create fresh epochs/rebuilds and bounded ten-minute backfill; terminal failures do not fight another platform/session. No deeper/weekend/full-session history guarantee or historical MBO. No provider test/repeated standalone probe is part of ordinary offline regression. Review and live handoff,then return to held Slice2 only after actual connection acceptance.

### Isolated workspace Slice 1

[Scope/verified results](STATUS.md#workspace-slice1), [approval](DECISIONS.md#workspace-slice1-decision). Existing typecheck/test/build commands apply. Start a freshly loaded owned loopback hub on a free port, e.g. `cmd /c "set TRADEDESK_PORT=8756&&npm start"`, then `/workspace.html`. User's running 8753 hub was untouched and may retain old frame CSP; new route needs a fresh hub. `/` and proof remain separate; no provider/auth command needed.

Origin/port-local storage: `tradedesk.workspace.slice1.v1` and cleanup key. Import existing desk reads current legacy chart/watch/link/settings/drawings only and explicitly replaces this isolated workspace; save its arrangement first if desired. Existing tools/runtime named layouts are not migrated/modified. Active panel does not retarget designated-primary context. Panel target + Pop out panel opens; Return windows/panel Return to main docks. Main-close closes children; saved externals restore docked until explicit reopening. Invalid saved records are withheld/recovered, bytes retained until explicit Save/Import; missing source requires explicit Import. Default arrangement preserves settings/models. Three-chart Slice 1 bound is not product ceiling. Review before Slice 2/implementation commit.

Rithmic email supplies RApiPlus.NET 13.7.0.0 location; package/plugin compatibility/rights review pending, not downloaded/validated. Earlier SDK-email wait passages are historical; no download/provider/auth action here.

Later scope supplement: the [bounded offline proof/window rule](DECISIONS.md#dockview-proof-decision) separately authorizes its loopback build/server/browser evaluation. Earlier docs-only/no-server-next wording below belongs to the preceding documentation slice. Full integration/provider/credential/job/remote operations remain gated.

<a id="dockview-proof-operations"></a>
### Isolated Dockview proof operations

Acceptance supplement: [current STATUS](STATUS.md#dockview-proof-slice) and R07 distinguish completed bounded window/owner/schema/range checks from remaining manual acceptance. The checklist below remains useful for repeat regression; its simultaneous-window/main-close/schema/owner items are no longer all untested. Native child gestures, background/minimize, real permission policy, physical monitor/DPI and heap checks remain open.

Later user-reported supplement: pop-out/move, pan/wheel zoom/crosshair/resize/sharpness on the other monitor, return retaining zoom/position, reopen and child responsiveness with main minimized passed on the user's setup per STATUS/R07. The checklist below is a future regression reference, not a new request to repeat those hands-on checks now. Stress/heap, real permission-policy permutations, missing-monitor recovery and measured mixed-DPI behavior remain limits; full integration/commit require separate approval. Leave the user's currently running 8753 hub untouched during documentation work.

Only after the recorded proof approval: `node node_modules/typescript/bin/tsc --noEmit`, `node --test tests/*.test.mjs`, `node node_modules/vite/bin/vite.js build`. Start only an owned loopback hub on a free proof port, e.g. PowerShell `$env:TRADEDESK_PORT='8753'; node server/hub.mjs`; browse `http://127.0.0.1:8753/dockview-proof.html`. Current desk remains `/`. Stop only the hub started for this check. No provider/helper/credential command is needed. Node/npm shim on this host was broken; installed Program Files npm CLI was used for the already authorized exact free-core install with ignored runtime cache, not a global npm upgrade.

Proof storage is browser-local and origin/port specific: `tradedesk.dockview-proof.v1`, plus `tradedesk.dockview-proof.cleanup`. It does not modify runtime/layout.json or named desk layouts. Keep that browser/origin for restore checks. Web Locks allows one proof owner; close the other proof main and reload if refused. Save before testing main-close. Saved windows restore docked with explicit Pop out reopening; browser restrictions and physical coordinates may prevent reopening/placement. A failed/invalid required-panel layout retains the last valid save; Default arrangement recovers the visible panels. Browser-local export/portability is not implemented.

Manual acceptance still needed after working-browser recovery: open A and B separately, verify native pan/zoom/crosshair/focus and resize on both, return them and compare settings/controller/subscriber counts; hide/reactivate tabs and repeat cycles; test native popup blocking/retry, missing/old/corrupt layouts and second-owner refusal; save with two children then main refresh/close, confirm children close and saved restore exposes both charts docked with retained settings; minimize/background the main during replay, move across physical monitors/DPI and test unavailable-monitor recovery. Inspect cleanup diagnostics for zero timers/subscribers/frames after shutdown and keep heap/leak claims separate from bounded counts. [R07](docs/DASHBOARD_RESEARCH.md#r07) owns raw verified results/gaps; [STATUS](STATUS.md#dockview-proof-slice) owns verdict and next action. Full integration needs another approval.

[STATUS owns current state/action-time gates](STATUS.md#current-state); [provider boundary](STATUS.md#provider-boundary) replaces historical auth handoffs below. Current manual consumers use owned native com.tradedesk.local.schwab/oauth_token; no keyring installation/old namespace/bootstrap repetition is prescribed. Accepted user bootstrap/quote/renewal are observations, not usable-token promises. Do not execute historical commands as follow-up to this slice. No provider/credential/server/task/commit/push/deletion action approved here; GitHub deferred.

Offline startup/export remains owned and credential-independent; bind only to 127.0.0.1. RUNBOOK owns logical-job registry/manual operations, with historical examples labelled at point of use. [Backup/review state](STATUS.md#preservation-boundary) accepts the personally verified additional-drive copy; retention/deletion separate. Rithmic waits for SDK/license/schema/rights/entitlement review, not gating completed bounded Schwab work.

[Design](docs/DASHBOARD_DESIGN.md) and [research](docs/DASHBOARD_RESEARCH.md) separate rules from raw ideas. Next action is independent read-only review, then user review, not the historical setup/resume checklist.


> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Original report below is dated evidence, not current token validity or renewed authorization.

## Current owned Schwab acceptance and stop point - 2026-10-04

User-operated owned bootstrap succeeded at 00:17 UTC; one SPY REST quote parsed at 00:30 UTC (HTTP 200, rowCount 1); explicit manual renewal succeeded at 00:31 UTC with expiresAt 2026-10-04T01:01:07.769632+00:00 and service com.tradedesk.local.schwab. Read-only local validation at 00:32:30.529694 UTC confirmed the saved renewed bundle, exact expiry, client-config binding, access/refresh token presence, verified HTTPS callback and omitted request scope. No values were exposed; socket construction and credential writes were denied. This implementation performed zero provider/refresh calls or credential writes. Evidence is user-quote-result.json, user-renewal-result.json and post-renewal-local-status.json under ignored output/schwab-auth.

Accepted scope: user-operated owned bootstrap, ONE pre-renewal parsed SPY REST quote, explicit user-operated renewal and independent local saved-bundle read/binding verification. No post-renewal quote check, freshness/streaming/market-open/full-session/candle-finality/history/options/new-grant full-capture acceptance. Expiry is an observation, not a future-validity promise. There is no unattended renewal, scheduler, feed, automatic retry or provider dependency in offline startup/export; capture/probe never renew automatically. Current consumers use only project-owned modules and the single native com.tradedesk.local.schwab/oauth_token bundle; no legacy dirs/config/helper/venv/keyring/credential fallback. No old credentials were copied or app permissions changed; the existing app can have Accounts and Trading rights, while this tool issues no account/order requests.

STOP tonight: user is done with terminal steps, and no additional quote, refresh or capture is requested. Later separately scoped work may verify one post-renewal quote and bounded QQQ/SPY history/options/capture, then actual market-open/session/extended-hours/recovery requirements; expiration may require newly authorized manual renewal. Rithmic remains gated on the requested SDK email and license/schema/rights/entitlements review, with Phidias preferred for evaluation. The SDK email does not gate completed Schwab work. Full archive ingestion/depth reconstruction, deferred preservation P3, retention/deletion decisions and unrelated authorizations remain pending; no deletion/push/schedule/provider startup. Separate-drive recovery is user-attested, not independently inspected here. This current summary supersedes earlier unconfigured/pending/expiry checkpoints below, which are historical.


## User-operated owned-grant SPY quote acceptance - 2026-10-04

At 00:30 UTC the user reported the documented one-request command returned {"status":"quote-parsed","symbol":"SPY","httpStatus":200,"rowCount":1}. This is user-operated acceptance of one parsed SPY REST quote using the newly bootstrapped owned bundle, not an independently repeated provider request. The documented command allows at most one GET /marketdata/v1/quotes?symbols=SPY&fields=quote, validates local binding/expiry, prints sanitized status and performs no refresh, credential write or market-data persistence. This implementation made no provider call. Source quote timestamp/prices/freshness were not included in the returned result; no streaming/market-open/finality/session/history/options/full-capture acceptance follows.

The main operator handed the user py -B scripts/schwab_auth.py renew --approved, with disclosure of token exchange and saved bundle replacement. This quote checkpoint preceded the successful 00:31 UTC user renewal recorded above; no renewal was run by this implementation. The combined documentation is committed at the current stop point. Broader six-request owned capture, history/options/session acceptance, streaming, Rithmic and all unrelated permission/schedule/account/order/deletion/push gates remain unchanged.


## Owned bootstrap success and current verification boundary - 2026-10-04

User reported at 00:17 UTC that local owned bootstrap returned stored, expiresAt 2026-10-04T00:46:50.724023+00:00, service com.tradedesk.local.schwab. At 00:18:16.142511 UTC this implementation locally read only the owned native bundle and verified structure, exact client-config binding, access/refresh token presence, exact https://127.0.0.1:8182 redirect, empty requested-scope field and an access expiry with more than the 60-second safety margin. Expiry matched the user report. Output includes booleans/timestamps only, no secret/client/token/callback-state values. Network socket construction and credential writes were denied in that check; providerCalls=0, refreshCalls=0, credentialWrites=0, legacyReads=0. Evidence: output/schwab-auth/local-status.json. This proves local availability/read compatibility at that instant, not future validity or provider market-data/renewal acceptance.

Current consumers import project-owned OAuth/native storage and validate the single owned com.tradedesk.local.schwab/oauth_token bundle. No legacy path/helper/environment/config/keyring fallback exists in those consumers. User bootstrap success supersedes prior unconfigured statements below; those checkpoints remain historical. Saved Schwab capture and finite manual quote/history/options routes are owned, but no new-provider market-data call or refresh was performed in this verification. Earlier REST evidence used the prior namespace and does not certify this newly issued grant.

> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Smallest next user-operated provider check, after explicit authorization, is ONE SPY quote GET to https://api.schwabapi.com/marketdata/v1/quotes?symbols=SPY&fields=quote, using the owned access token. From this repository in PowerShell:

```powershell
@'
import json, sys
from datetime import datetime, timezone, timedelta
from engine.schwab_oauth import read_owned_token, windows_store
from engine.schwab_rest import MarketDataRest, SafeFailure, failure_category
try:
    token = read_owned_token(windows_store())
    if datetime.fromisoformat(token['expires_at']) <= datetime.now(timezone.utc) + timedelta(seconds=60):
        raise SafeFailure('auth')
    result = MarketDataRest(token['access_token'], max_requests=1).request('quote', 'SPY')
    print(json.dumps({'status':'quote-parsed','symbol':'SPY','httpStatus':result['httpStatus'],'rowCount':len(result['rows'])}))
except Exception as error:
    print(json.dumps({'status':'blocked','failureCategory':failure_category(error)}))
    sys.exit(2)
'@ | py -B -
```

> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

This command reads only the owned bundle, enforces binding/expiry and a one-request adapter budget, and prints only parsed status/symbol/HTTP status/row count or sanitized failure category. Zero provider requests if local checks fail; otherwise one GET maximum, no retries, redirect following, proxy inheritance, refresh, credential writes, market-data persistence, subscriptions or account/order calls. It has NOT been executed here; syntax checked only. Expiry is time-sensitive: after 00:45:50.724023 UTC this grant fails the 60-second margin; a later check may need separately approved manual renewal, whose actual acceptance remains outstanding. No automatic renewal.

> Historical (as of 2026-10-04), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

After a successful quote check, the existing py -B scripts/schwab_probe.py is a broader maximum-six-call check: QQQ/SPY each GET /marketdata/v1/quotes, /marketdata/v1/pricehistory and /marketdata/v1/chains, with bounded two-day history/45-day options selection and sanitized local report persistence. py -B scripts/capture_schwab.py uses the same maximum six endpoints and additionally commits owned normalized capture/latest state and chart exports under runtime/schwab. Both need separately authorized user invocation; neither refreshes credentials. Real owned-grant REST/capture and manual renewal acceptance remain pending. Sunday UTC/Saturday local REST data does not prove streaming, market-open freshness, full-session/extended-hours completeness or candle finality. No Rithmic/feed/schedule/permission change/deletion/push follows from bootstrap success.


## Local pre-browser failure diagnosis and safe preflight - 2026-10-03

Reported user bootstrap stopped after the callback prompt and before the authorization URL. That position is before provider requests/credential reads or writes, callback listener, browser launch or returned-code handling: this custom CLI does not launch/probe a local HTTPS server or launch a browser at all. The original generic exception catch destroyed the exact cause. Valid synthetic app credentials plus a blank callback entry reproduce successfully through the actual CLI and mocked exchange. Therefore the exact registered callback/default is not a reproduced cause; entered values are unknown and were not inspected. No provider rejection can be inferred. The remaining local possibilities at that point are callback input completion, client/config validation or authorization-plan/state generation. New diagnostics identify the exact allowlisted stage/category without printing exception/value/URL/state details.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Next minimal diagnostic after review is `py -B scripts/schwab_auth.py preflight` in the ordinary interactive Windows console. It asks for the same operation confirmation and hidden local client credentials, then Enter for the verified callback. It performs no credential backend access, lock/store operation, network, browser launch or persistence, and prints either preflight-passed or sanitized stage/category. Share only that category/stage, never values or the returned callback URL. A passing preflight is local compatibility only, not provider authentication; do not blindly retry a bootstrap until any failing field/stage is resolved. Real bootstrap/exchange/storage remain action-time handoff operations.

Read-only V2 reference comparison at d71f9bf7eefd9cbde8989f553bcc2e2893722a45 inspected only scripts/schwab_bootstrap.py, smoke_quote.py, config.py, broker/schwab_rest.py and shared/keychain.py. Source hashes/findings are output/schwab-auth/source-comparison.json. No legacy module/config-loader execution, .env/settings values, credentials or token contents were read. V2 code defaults scope to None and omits it; uses the same authorize/token endpoints, UTF-8 base64 client-id:client-secret header, code/redirect/refresh grant forms and refresh-token fallback. Its nonsecret config parser strips surrounding whitespace/matching quotes, whereas app-key values were not inspected here; there is no evidence to add a key suffix. V2 treats client secret as opaque/nonempty; the new ungrounded colon restriction on the secret was removed (control characters/empty secret remain refused). Client ID still rejects colon delimiter/whitespace. V2's stale source-code default HTTP /callback is not copied over the verified production HTTPS screenshot. V2 full-URL flow checks state; its bare-code bypass is not adopted. V2 smoke_quote can auto-refresh and has split keyring entries; new renewal stays explicit with a coherent single owned native bundle. No V2 runtime dependency is introduced.

The separate online researcher reports the current official general [Schwab OAuth guide](https://developer.schwab.com/user-guides/get-started/authenticate-with-oauth) confirms HTTPS callbacks and app-specific credentials; Trader-specific reference is login-gated. This executor's web extraction returned no readable page text, so it does not claim direct verification of Trader-specific scope requirements. The researcher also reports maintained schwab-py preserves the app key, omits a scope argument and carries state; its local HTTPS-server/browser setup differs from this manual custom CLI and is not evidence of a server problem here. RFC optional-scope semantics alone are not Schwab-specific setup proof. No new scope/key suffix/permission expansion is requested.


> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

## Current Schwab independence handoff - 2026-10-03

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

The later user instruction resumes Schwab-only work and supersedes the earlier SDK-email stop for Schwab. Owned bootstrap/manual renewal code is implemented and tested offline; real owned configuration/auth/provider acceptance is still blocked pending action-time approval and local secret entry. Rithmic remains awaiting its SDK email; no feeds, schedules, account/order APIs, deletion or push are authorized. User reports a verified separate-drive backup; its location/evidence were not supplied, so this is user attestation, not an independently inspected recovery copy or deletion clearance.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

After explicit approval, from this repository in PowerShell run `py -B scripts/schwab_auth.py bootstrap --approved`. This uses standard-library Python and native Windows Credential Manager, with no keyring package, legacy helper/environment/config or old namespace access. The sole generic credential target is `com.tradedesk.local.schwab/oauth_token` (service/entry). Its single JSON bundle includes client ID/secret, registered redirect, empty requested-scope field and any returned scope metadata, access/refresh tokens, observed expiry and exact client-config binding. Bootstrap/renewal each use one native credential replacement; there is no separate config write or cross-entry rollback window. Legacy and prior unconfigured two-entry formats are not read or migrated. Secrets and returned callback URL are entered through hidden local prompts, never chat/CLI arguments/files/logs. Redirected stdin/stdout is refused before hidden reads, and GetPassWarning becomes an error before echoed-input fallback; an ordinary interactive Windows console is required. Do not launch under terminal recording/transcription. No secret value has been entered/read/copied/written by this implementation task.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Minimum operator handoff: inspect the registered app in [Schwab Developer Portal](https://developer.schwab.com/products/trader-api--individual/details/documentation/Retail%20Trader%20API%20Production). The user-provided production screenshot is ReadyForUse and confirms callback exactly `https://127.0.0.1:8182` (no appended slash), with Accounts and Trading Production plus Market Data Production. OrderLimit 0 does not prove restricted permission. Keep these app products unchanged and type MARKET-DATA-CALLS-ONLY to confirm only this tool's call boundary, not an app-level permission reduction. No port/listener is opened by this workflow; the verified callback uses port 8182. Enter client credentials locally; press Enter at the callback prompt to retain the verified URL. There is no scope prompt and the authorization URL omits scope. No minimum scope or permission reduction is guessed. OAuth makes scope optional and permits a server default or invalid-scope refusal ([RFC 6749 sections 3.3/4.1.1](https://www.rfc-editor.org/rfc/rfc6749.html#section-3.3)); current Schwab-specific default-scope requirements were not independently retrievable from its public portal. If the provider refuses omission, stop for evidence-backed diagnosis instead of inventing a scope. Open the generated authorization URL manually, review any terms/permissions before consent and cancel unexpected account/order permissions. After redirect, a failed loopback page is expected without a listener; paste its complete address into the hidden local prompt. Scheme/host/port/path, single code and strong state must match before the sole token POST. If Schwab omits state or returns an unsupported callback shape, stop for bounded diagnosis, never bypass validation. Public portal content was not retrievable for independent scope verification. The verified screenshot supplies callback/products, but no OAuth scope string; no secret-bearing settings were opened. Registered redirect remains exactly unchanged in authorize/token requests. Callback validation accepts only the browser's equivalent empty/root-slash path; wrong path/port/host/state remains rejected. State is sent and required back per OAuth; provider-specific behavior still awaits approved execution.

Fresh user reauthorization is the supported route. An old refresh grant is bound to its issuing client and remains validity/rights dependent; no safe migration is asserted without inspecting that matching context. This command does not read/copy the old grant or namespace. Reuse of the same approved portal app can be decided by the operator without any legacy runtime dependency. A new app/changed product/permissions/terms requires explicit review before consent.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved handoff/example, not a current execution instruction. Bootstrap/pre-renewal quote/manual renewal subsequently succeeded; first-expiry and pending-auth clauses are superseded. Broader capture/future renewal still need action-time approval.

Later separately approved manual renewal: `py -B scripts/schwab_auth.py renew --approved`. It reads only that owned bundle, validates its binding and makes one bounded POST to `https://api.schwabapi.com/v1/oauth/token`; no retry, proxy inheritance, redirect following, scheduler or capture side effect. Rotated refresh tokens are retained; absent refresh replacements retain the owned prior token. Invalid response or explicit scope mismatch fails before credential writes. Provider refresh expiry is unknown; refusal requires user reauthorization, not guessed lifetime. Each Windows credential blob is capped at 2560 bytes; oversized results fail without writing rather than silently split/store elsewhere. Bootstrap and renewal validate the entire bundle before a single write; injected failed writes retain the prior coherent bundle in mocked tests, and retry replaces both config/token together. Capture, probe and renewal all reject absent/mismatched bindings before provider IO. No application rollback writes are required; actual native storage behavior/durability is still unverified. A successful exchange followed by a storage failure may already consume the authorization code or rotate the remote refresh grant: local coherence does not prove remote grant validity. Do not retry the consumed code; use a fresh user authorization if needed. Mocked retry checks test storage replacement only, not provider code reuse. Credential storage or provider failures are sanitized; OS write durability and actual provider authentication remain unverified until approved execution.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Preserved post-bootstrap handoff, not an instruction to repeat completed setup or run an auth-check/capture in this documentation slice. Future six-call capture remains separately scoped.

After approved setup, separately approve the finite auth-check and six-call REST capture (`py -B scripts/schwab_probe.py --auth-check`, then `py -B scripts/capture_schwab.py`). Renewal never automatically calls either. Owned saved-data re-export remains `py -B scripts/capture_schwab.py --export-only`; it needs no credentials/provider. Saturday REST responses do not prove live streaming, market-open freshness, candle finality, full-session/extended-hours completeness or futures entitlement. Rollback: stop invoking auth/provider commands, revert code/rebuild while retaining owned data; do not delete credentials/archives or restore legacy resources automatically.



> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#current-state). This checkpoint/checklist is superseded; use current provider/backup/approval boundaries instead of repeating its setup steps.

## Current verified state and today's stop point - 2026-10-03

Offline operation uses TradeDesk-owned code, runtime and independently installed Node/Python. The reviewed chart intake remains a bounded NQZ6/ESZ6 sample (3420 observations); broader market archives are preserved separately and have NOT been bulk-ingested. No continuous/live provider, full CME/session/finality, tick/depth replay or broker/order acceptance is claimed.

Primary archive: `C:\Users\doubl\Projects\TradeDesk\runtime\preservation\archive`. Separate recovery copy: `C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03`. Each completed manifest contains 6467 entries referencing 6309 unique objects, 57452980674 bytes (57.45 decimal GB): 6325 selected legacy market-data entries, 113 minimal source/commit/tree provenance entries and 29 owned offline-runtime entries. Forty-three legacy SQLite entries plus two owned SQLite stores reopen with recorded table counts; raw objects and both manifests are hash-verified. There are 74 explicitly excluded coordination/empty/nonmarket files inside selected scopes and zero validation refusals. Source config, .env, tokens, credentials, logs, environments, private journal/general report trees and V3 run-health/locks were outside the preservation selection. This is not an unrestricted backup of every old directory.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#preservation-boundary). These two named C: copies retain their historical verification facts. User personally verified an additional other-drive copy October 3 at 22:58 UTC; no creation/reverification task remains. Auth/setup clauses below are superseded by the current provider boundary.

Both copies are separate ordinary byte copies on the SAME C: physical disk, with no symlinks/hardlinks or old-directory fallback. They survive loss of a legacy directory and primary-directory mistakes, but do not protect against C: disk/host failure. Approximately 182.63 GB remained free at final machine audit. Bounded independent preservation review accepted 258363f; a separately approved other-device/offline backup and outstanding retention/auth decisions remain required before any later deletion decision; legacy deletion is NOT authorized or ready.

The owned native credential target is `com.tradedesk.local.schwab/oauth_token`. User bootstrap reported success at 2026-10-04 00:17 UTC, and read-only local validation confirmed its coherent bundle/binding at 00:18:16 UTC with expiry 00:46:50.724023 UTC. No old Credential Manager fallback or keyring dependency remains. The pure AuthPlan still refuses implicit execution; explicit owned bootstrap/renewal is separate. Saved Schwab export remains offline. One user-operated pre-renewal SPY quote and explicit renewal are accepted; post-renewal quote and broader history/options/capture remain pending; this status check made no provider/refresh call or credential write. Expiry was valid only as observed, not a future access guarantee.

User reports the Rithmic SDK request has been sent; awaiting the email reply. Phidias plugin is the preferred integration route to evaluate after the SDK/rights reply, not a deployed/verified integration. Existing async-rithmic 1.6.6 work is offline mock/schema evidence only. STOP for today after documentation, local commit and independent-review handoff. Do not start providers, install feeds/schedules, spend credits, renew credentials, publish/push or delete anything as a follow-up to preservation.

## Independent review acceptance and deferred verifier hardening

Independent review accepted 258363f18e4014bd3215b0ce427c5d02a4f6971e within the archive/offline scope. It relied on existing full 57 GB hash reports and independently checked all paths/sizes in both copies, manifest byte identity, actual Rithmic quick_check/219039 bars/four contracts, V3 CSV 126 rows/hash, three Git object IDs and five preservation/two auth tests. No conflicting duplicate metadata occurs in the current 6467-entry manifests. Existing live/auth/market-completeness/deletion limitations remain.

Deferred nonblocking P3 for the next separately scoped verifier work: engine/preservation.py:114 currently skips per-entry metadata validation for a previously seen object. A synthetic second entry declaring 999 bytes for a 9-byte shared object was accepted. Validate metadata for every entry and add an independent conflicting-duplicate regression test in future work. Do not implement this tonight. STOP awaiting the SDK email; this accepted archive does not authorize deletion or provider/auth work.

## Current owned archive verification and restore

Data preservation is complete within the stated scopes; it is not bulk chart ingestion. Manifest SHA-256 is `2761e94114c0d49eb6d9c8652e00786c5bb93a6e25b2bc7a52cdaa3f119f0218` in both locations. Files remain outside Git. Do not rerun preserve/backup blindly: archive creation refuses an existing manifest/destination; all originals remain intact.

```powershell
# Ordinary offline chart paths:
py -B scripts/import_history_sample.py --export-only
py -B scripts/capture_schwab.py --export-only
npm.cmd start
# Finite verification; full archive verification reads about 57 GB and can take minutes:
py -B scripts/preserve_archives.py verify
py -B scripts/verify_preservation.py --backup C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03
py -B scripts/verify_offline.py --browser
# Explicit restore from the independent directory; refuses overwriting a destination:
py -B scripts/preserve_archives.py restore --archive C:\Users\doubl\Documents\TradeDesk-Backups\2026-10-03 --key 'v2:data/forward_capture/rithmic_bars.sqlite3' --destination runtime/restored/rithmic-bars-from-backup.sqlite
```

The JSON manifest maps `repo:sourcePath` to a canonical SHA-256 object under objects/<prefix>/<hash>.sqlite or .blob; restore accepts slash or backslash logical keys. Source paths/commits are historical metadata, not filesystem fallbacks. Restoring bytes never launches a provider, imports source applications, installs tools or enables schedules. A fresh machine separately needs independently installed pinned build dependencies/Python and appropriate IANA timezone data for calendar features; no old environment is reused.

SQLite snapshots used mode=ro/query_only read transactions and the supported backup API with existing WAL visible. Main/WAL hashes before/after prove byte stability per extraction; SHM reader coordination is not a preservation/integrity claim. Every snapshot passed quick_check and table-count equality. Backup files were independently copied/hash-checked, all SQLite entries reopened/count-checked; redundant full cell checks were not rerun on byte-identical backup copies. Guarded actual restores cover 219039 Rithmic bars (four exact contracts) and 126 V3 trades; trade/MBO/depth backup objects and three original Git commit objects reopen/validate without old paths or provider imports. Quick_check is not a claim of full exchange coverage, final flush, completeness or provider authenticity.

Machine evidence: output/preservation/archive-verification.json and restore-acceptance.json; existing chart evidence output/history-sample/acceptance.json. Legacy logical-job registry below remains historical/retired; this implementation performed no legacy controls or restarts.


From C:\Users\doubl\Projects\TradeDesk in PowerShell, with Node 22.12+:

```powershell
npm.cmd ci --offline --ignore-scripts --no-audit --no-fund
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd start
```

Open http://127.0.0.1:8740. This command starts only the offline hub; manual provider code is separate and auth is currently unconfigured. Stop this foreground command with Ctrl+C. Never stop processes by broad name. TRADEDESK_PORT can select an unused port. Runtime is fixed to this new repository's runtime/ so the hub, installer, fixture and recovery scripts share one location; it never points to V2/V3.

The default dataset is the recorded slice if installed; otherwise explicitly labelled synthetic. Select source/timeframe, play/pause, step, reset, seek and fit. Source time is historical UTC, not current market freshness. Gaps are counted and marked without invented candles. The OHLCV readout describes the latest displayed bar; SMA 10 uses the displayed timeframe's bars, including the current partial aggregation bucket. Only the latest selected source response can replace the chart. The primary source and instrument selectors support recorded NQ/ES/QQQ/SPY; changing source is not a futures contract roll.

## Consistent recorded fixture and recovery

Python 3.13 standard library is sufficient (no V2 modules imported):

```powershell
# Historical extraction is already preserved; do not re-extract from legacy paths.
py -B scripts/preserve_archives.py restore --key 'own:runtime/fixtures/recorded-nq.json' --destination runtime/recovery-check/recorded-nq-from-archive.json
npm.cmd run backup:fixture
```

The extractor uses URI mode=ro, query_only, one transaction and bounded SELECTs. It writes only runtime/fixtures/recorded-nq.json. It does not open source application modules or copy an active main database. Recovery copies this small consistent JSON snapshot into runtime/recovery-check and verifies SHA-256 and data validity. Do not repeat extraction merely to refresh a pinned acceptance fixture.

## Independently install a tool

After building the host once:

```powershell
npm.cmd run build:tool
npm.cmd run install:tool
```

In the running desk click Refresh catalog, choose Session summary, Add tool. Configure Lookback bars; settings and tool presence persist in runtime/layout.json. Reload restores them. Remove releases subscriptions. To update, change the independent tool source/manifest version, build that tool and install again, then Refresh catalog. Host dist/ is untouched. Installer retains the preceding installed version under runtime/tool-backups; npm.cmd run rollback:tool restores it. Refresh catalog after rollback. A missing/incompatible tool retains its saved settings in a visible placeholder. Tool API 1 is the current supported version; incompatible manifests are rejected before loading.

## Tool developer contract

Use tools/session-summary as the example. Export mount(context) returning destroy(). The context supplies current immutable-by-convention replay state, latest-state subscription, ordered-bar subscription, settings, element and AbortSignal. Dispose timers/listeners/subscriptions in destroy and honor AbortSignal. Build an ES module named bundle.js and a manifest with ID/version/API/settings. Runtime tools are trusted installed code with same-origin privileges, not sandboxed extensions. A new backend capability may still need an engine deployment; an existing-stream frontend tool needs no host rebuild.

## Scope and troubleshooting

Missing fixture is not live-data failure. Bad fixture contracts fail loudly. No missing bar is fabricated. Keep backups and original histories. Phase 3 includes offline ES/ETF charts and saved GEX; it has no provider ownership, full-session acceptance or AI. Later live trials must use the separately authorized ownership/cutover runbook, never this offline launcher.

Runtime and generated QA artifacts are ignored by Git. STATUS.md records executed checks and evidence; no result is inferred from build success alone.

## Repeat Windows browser acceptance

With an already installed Python Playwright environment and Microsoft Edge:

```powershell
py -B scripts/browser_acceptance.py
```

This reuses the installed test runner only; it imports no V2 application code and -B avoids bytecode writes. The script checks its port is free, starts/stops only its own node hub, blocks outbound page requests, builds only the independent tool, temporarily updates/restores that tool's source for the version demonstration, and records output/playwright/acceptance.json plus screenshots. It preserves the previous new-project layout in output/playwright/prior-layout.json, then leaves a reviewable recorded-chart/tool layout. It never launches live feeds or manages Windows tasks. A fresh host build must already exist. Simultaneous layout edits across multiple tabs are outside this release's acceptance.

## Phase 3 comparison desk

Below the primary chart, use the two comparison source/timeframe/cursor controls independently. Remove/Add chart owns and disposes each chart; at most three charts total. Link replay time deliberately applies the primary completed-minute cutoff, including after asynchronous source load. A cutoff before a comparison history begins clears bars/options; unlink restores its independent cursor. Failed source loads restore the selector to retained data.

Choose desk-nq / desk-es / desk-qqq / desk-spy for the overlapping September 18 17:00–18:59 UTC recorded slice. Replay availability and ordered-event sourceTime describe completed minute close; candle x coordinates retain bar start. Options select only snapshots received by that close. After 180 seconds they are stale and overlay lines are withheld. At cursor 8 the first recorded options are available; near the end of the two-hour slice these limited snapshots are stale.

GEX uses +call/−put gamma × OI × 100 × options spot², USD per 100% move. The flip is an ascending-strike cumulative zero cross, not repriced dealer gamma. Legacy maps contain the saved two-expiration / ten-strike selection, with native Greeks and unknown OI effective date. Expiry eligibility compares saved expiration date to snapshot America/New_York date; same-day is retained and no universal intraday cutoff is inferred. No live-grade calendar or predictive edge is claimed.

Projection uses the saved futures quote / ETF quote ratio, not futures last / options-computation spot. All 24 ratios independently match saved quote inputs; 15 differ from the options-spot denominator. Exact quote event timestamps are absent from these normalized snapshots: reproduction does not establish quote freshness or actual one-tick projection accuracy. Original chains remain unchanged; runtime/options/projection-inputs.json holds separately verified inputs/provenance.

Profile distributes bar volume uniformly through its OHLC range; it is not trade-at-price. Configure bucket size per comparison chart. Session high/low cover only loaded history; RTH open appears only when the actual 09:30 New York bar exists. CVD plots only a known recorded aggressor component; total delta is unknown whenever volume is unknown. ETF delta/CVD stays unknown and no side volume is fabricated.

Select Horizontal line and click the chart, or Trend and click two distinct times. Drawings persist by panel and dataset, follow chart pan/zoom/resize, and Clear drawings removes only the current dataset's annotations. Turn drawing off before normal navigation. Watchlist Move up/Hide/Reset persist; freshness is relative to the independent primary replay cursor, not today's market clock. Named layout controls save/restore the full workspace under runtime/layouts; names allow letters/numbers/spaces/hyphens. Single-operator use remains the acceptance scope.

Additional checks (existing local Windows Python/Edge, no downloads):

```powershell
py -B scripts/verify_phase3.py
py -B scripts/verify_projection.py
py -B scripts/browser_phase3.py
```

The projection verifier performs bounded read-only source queries and writes only local runtime/evidence. The Phase 3 browser script uses its own loopback port 8742, restores the prior current layout, and stops its own hub. Its named acceptance layout is retained in ignored runtime for review. Browser plugin was unavailable; the existing local Playwright environment is reused without importing V2 application code. Evidence is in output/phase3 and output/phase3-math.json / phase3-ratio.json. The baseline browser script can use TRADEDESK_PORT=8741 if 8740 is occupied; it stops only its own process.

## Phase 4 independent offline recorder and diagnostics

The Node hub remains offline at 127.0.0.1:8740. It reads reports only; UI/hub shutdown does not own the recorder. These finite synthetic commands never load credentials or contact a provider:

```powershell
npm.cmd run test:phase4
npm.cmd run recorder:demo
npm.cmd run recorder:inspect
py -B scripts/offline_recorder.py export
py -B scripts/offline_recorder.py reprocess
npm.cmd run audit:maps
py -B scripts/verify_offline.py --browser
```

The demo uses three synthetic trades, simulated disconnect/retry, bounded startup/backfill, ID overlap and a finite fake ticker capture. Repeating it is safe and does not refresh markets. Export creates a new uniquely named consistent SQLite backup; inspect/reprocess read this new app's store. Files remain under runtime/phase4. No source dataset is deleted or copied. Production-shaped demo limits are deliberately small: 1000 events, 32 pending entries, 8192 bytes per normalized event; they are synthetic test-store caps, not live retention approval. Default Store caps are 10000/256/8192. Cap/disk/queue failures stop progress and stay visible; no oldest-data deletion occurs.

Open Offline pipeline diagnostics and Refresh diagnostics to see the last saved recorder report, its report age, checkpoint, gaps/failures and current-map audit limitations. Saved-report is not a running-feed or fresh-market verdict. Missing/unreadable reports remain explicit. Event source time, receipt time, availability and ordered sequence are different. Pending queue entries are not durable until commit; interrupted writes retry atomically. Unverified changed-ID records are audit conflicts, never additional trade volume. Missing IDs retain legitimate identical trades and uncertain overlap.

New-app provider locks live under this repository runtime/phase4/ownership for all cooperating stores/trial directories. OS lifetime releases on crash; lock files may remain harmlessly. Do not delete lock files or SQLite owner rows to force ownership. A copied advisory row can be replaced only after acquiring the OS lock; active lock still blocks restored backups. This says nothing about legacy owners; no process/task metadata reads are required or permitted by this runbook. ForcedLogout/auth/entitlement are terminal; explicit offline rerun uses a new fake adapter, no provider reconnect fight.

The map audit reads bounded sanitized source SQLite rows using URI mode=ro/query_only and one transaction, without provider/application imports, copying/checkpointing a source database, or altering pinned replay fixtures. Research/legacy raw contracts are independently recomputed. Current full-map summaries/banked strikes lack retained raw contracts: definitions/ratios only, full raw gamma unavailable. Synthetic tests exercise full-map coverage rules separately. Exact expiry time, OI effective date, current freshness and precise projection quote times remain unknown.

Future live prerequisites are separate authorization, vetted real data-only transport and protocol contracts, verified data rights and legacy ownership handoff, authorized bounded runtime/retention and rollback/session acceptance. No later trial is scheduled or connected here.

Provider schema acceptance: `py -B scripts/provider_provenance.py --v2 <reference> --v3 <reference>` writes the source-hashed capability matrix. The aggregate verifier also runs `scripts/verify_sdk_adapters.py` with the independently installed async-rithmic==1.6.6 interpreter (async-rithmic 1.6.6), mocked sends and blocked sockets/DNS/HTTP/environment lookup. No source application or credential configuration is imported. The optional pin is feeds/rithmic/requirements.txt; no dependency installation was needed. See docs/PROVIDER_ADAPTERS.md for named Schwab profiles and remaining verification.

## Logical ownership registry (single registry)

Observed/verified 2026-10-03 16:33:20 UTC by the separate sole shutdown operator. All nine exact V2 tasks under `\TradeDesk\` have Enabled=false / State=Disabled; no attributable V2/V3 operational processes or listeners on 8765/8766/8730 remained. Two zero-owner observations, including 45 seconds beyond the documented 15/30-second keepalives, support quiescence within the verified ownership scope. No V3 task or active owner was found. This implementation performed no process/task controls.

| Logical job / purpose | Verified owner / scheduler | Timezone | Inputs -> outputs / dependency | Disposition / successor / restore boundary |
|---|---|---|---|---|
| chart-stack / legacy desk application | TTD-V2, Windows `\TradeDesk\chart-stack` | exact original trigger in preserved XML; not independently interpreted here | chart/capture inputs -> old desk/history | retired, task disabled; new offline desk; authorized manual restore only |
| futures-capture / futures bars | TTD-V2, Windows `\TradeDesk\futures-capture` | preserved XML | futures transport -> retained bars | retired, task disabled; new live gate disabled |
| options-levels-capture / options maps | TTD-V2, Windows `\TradeDesk\options-levels-capture` | preserved XML | options/quotes -> retained maps | retired, task disabled; saved offline maps only |
| rithmic-capture / tick history | TTD-V2, Windows `\TradeDesk\rithmic-capture` | preserved XML | Rithmic data -> retained history | retired, task disabled; new live gate disabled |
| front-month-resolve / rollover | TTD-V2, Windows `\TradeDesk\front-month-resolve` | preserved XML | contract configuration -> roll selection | retired, task disabled; automatic rollover unsupported |
| macro-capture / macro records | TTD-V2, Windows `\TradeDesk\macro-capture` | preserved XML | external facts -> macro records | retired, task disabled; local prep cited facts manually |
| morning-desk-check / health report | TTD-V2, Windows `\TradeDesk\morning-desk-check` | preserved XML | old app state -> health report | retired, task disabled; manual offline diagnostics |
| eod-session-review / EOD report | TTD-V2, Windows `\TradeDesk\eod-session-review` | preserved XML | prep JSON + session -> report | retired, task disabled; manual local review successor |
| edge-scout / research report | TTD-V2, Windows `\TradeDesk\edge-scout` | preserved XML | research history -> research report | retired, task disabled; no successor in this slice |
| V3 source/application | TTD-V3; no identified task/process/listener | no active trigger found | preserved source/history | retired operational use; read-only reference |
| Erroneous GoogleDoc producer | unidentified | unknown | unknown -> GoogleDoc | unresolved; no recreated job or publication |
| Offline prep / review | TradeDesk scripts/local_brief.py; manual, no scheduler | explicit UTC timestamps; NYSE America/New_York | normalized input -> versioned prep JSON/Markdown -> review | offline/manual; no automatic restore/live gate |

[Shutdown verification and preservation manifest](runtime/legacy-shutdown/20261003T1629Z/SHUTDOWN.md) and [manual restore boundary](runtime/legacy-shutdown/20261003T1629Z/RESTORE.txt). Original nine task XMLs and tasks-before.json preserve definitions/settings; no task was deleted. Repository/history/databases/WAL/reports remain in place. Metadata manifest is not a data backup or integrity check. Restore/re-enable/provider launch needs separate explicit authorization; never rerun the shutdown procedure or automatically restore tasks.

Three chart workers required forced termination after grace attempts; their final buffers/cleanup are unverified. Tick/options orderly disappearance also does not independently prove buffered-write completion. Do not claim lossless shutdown. Arbitrary renamed external launchers are outside the operator ownership proof.

Shutdown source-state records V2 HEAD d71f9bf7eefd9cbde8989f553bcc2e2893722a45 and V3 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4. Earlier fixture/formula provenance pins remain historical, not claims that current V2 HEAD stayed unchanged.

## Manual local prep and session review

Finite commands from this repository; no scheduler, provider or cloud publisher:

```powershell
py -B scripts/local_brief.py demo --instrument NQ --synthetic
py -B scripts/local_brief.py demo --instrument ES --synthetic
py -B scripts/local_brief.py prep --input runtime/briefs/demo-nq-input.json
py -B scripts/local_brief.py review --prep runtime/briefs/prep.json --input runtime/briefs/demo-nq-review-input.json
py -B scripts/local_brief.py demo --instrument QQQ
py -B scripts/local_brief.py demo --instrument SPY
```

Open runtime/briefs/prep-nq.html or prep-es.html and the matching review-nq.html/review-es.html for complete **synthetic** demonstrations. Manual prep/review writes prep.html/review.html; JSON and Markdown companions preserve the same packet. Same inputs reproduce identical packet IDs and output bytes. These fixed local names replace only prior generated briefs. Source fixtures/stores remain unchanged. Browser acceptance: scripts/browser_brief.py with the existing installed Edge/Playwright interpreter; screenshots/checks live in output/briefs.

Input schemaVersion=1 requires source, quality, instrument, actual contract, asof, targetSession and bars. Parsed session/expiry dates are normalized to YYYY-MM-DD before holiday/early-close lookup or identity comparison, so compact ISO dates cannot bypass calendars. Normalized bars require eventTime (minute start), receiptTime, contract, open/high/low/close and explicit completion evidence: kind=bar_close or finalized_bar, final=true (boolean), completedAt and nonempty completionSource. Completion must be at/after minute close and at/before receipt/asof. Forming, missing-finality or inconsistent records are excluded and counted; elapsed time cannot finalize their OHLC. Source/quality identify receipt inference separately from recorded times. Instrument NQ/ES requires explicit NQ/ES H/M/U/Z6 contract and sourced contractExpiry {contract,expiresAt,source,quality}; expiry must exceed target window and asof, otherwise explicit roll is required. No automatic roll or mixing contract histories. QQQ/SPY actual contract equals instrument. Review input independently requires source (nonempty string/object), quality (nonempty string), optional provenance object and bars; its own canonical inputHash is retained and displayed. Prep source/quality never labels review observations. Missing, malformed or integrity-invalid prep fails review with nonzero exit; unavailable market fields remain explicitly unavailable in review context. The exact hashed prep packet is retained unchanged as explicitly historical prep-asof context. Review revalidates retained quotes/maps against review asof under the same 180-second policy; stale data becomes unavailable in separate review-time fields/sections. HTML and Markdown display both review and historical-prep provenance/time roles.

Calendar **us-cash-reference-2026-v2** pins all ten 2026 closures and November 27 / December 24 13:00 ET closes, verified at https://www.nyse.com/trade/hours-calendars and https://www.nasdaqtrader.com/trader.aspx?id=Calendar (2026-10-03). QQQ/SPY use cash RTH 09:30-16:00 America/New_York, close exclusive. NQ/ES use exactly the same **US equity cash-reference RTH**, explicitly not full CME trading sessions or settlement windows. July 2, October 12 and November 11 are normal cash days. Python zoneinfo handles DST; unsupported years/products return unavailable. Full CME holiday/Globex calendar and clearing trade dates remain unsupported. Official https://www.cmegroup.com/trading-hours.html warns holiday hours may change/finalize approximately two weeks beforehand; cash closures cannot establish CME closures. Examples from independent parent research: NQ Good Friday April 3 trades until 08:15 CT despite cash closure; June 19 / July 3 until 12:00 CT with next-Monday clearing dates; November 27 / December 24 until 12:15 CT versus cash close 12:00 CT. Do not reintroduce the obsolete 16:15-16:30 ET halt (eliminated June 28, 2021, CME SER-8788).

Only complete observed minute coverage with receipt and minute close <= asof produces prior cash-reference H/L/close. Partial, missing, future-received and wrong-contract bars never manufacture full-session levels. Recorded QQQ/SPY demo retains the historical 120-minute fixture and explicitly withholds 390-minute-session levels. Complete synthetic NQ/ES examples independently verify full-window levels, EM and projection without claiming real prices or quotes.

Expected-move arithmetic adapts only pure percent / IV behavior from inspected V2 dashboard/premarket_prep.py expected_move (historical formula provenance 54bfd8178; current preserved V2 HEAD d71f9bf7). Input {model,eventTime,receiptTime,anchorTime,expiry,contract,underlying,anchor,source} is always **PRIOR-CLOSE anchored**, not silently recentered on current quotes or labelled morning forecast/settlement. Capture window is final 30 minutes of the prior cash-reference session, end exclusive, dynamically shortened on early close; target expiry must match target session. Paired ATM model additionally requires callMid/putMid/underlyingSpot, percent=(callMid+putMid)/underlyingSpot*100, coverage=paired-atm and quality=bid-ask-mid. Native ETF dollars project to futures index points through the captured quote ratio; only explicit QQQ/NQ and SPY/ES pairs are supported. IV fallback model iv-252-v1 explicitly uses VXN for NQ/QQQ or VIX for ES/SPY, ivPercent percent units and anchor*ivPercent/100/sqrt(252), with declared one-session/252-session proxy assumptions. No certainty or trading edge claim.

Futures EM requires prior quotePair {futures,etf}, each with exact contract, price, eventTime, receiptTime, source and quality. Anchor and native ETF spot must match their captured quotes. CurrentQuote has the same quote contract and is displayed separately. Projection requires explicit native ETF underlying and contract (QQQ for NQ, SPY for ES), model=quote-ratio-v1, mapIdentity, nativeUnits=ETF dollars, source/quality, eventTime/receiptTime, levels (named native price values), and its **current** quotePair. Ratio=futures quote/ETF quote; named native prices multiply by that ratio. Quotes/maps must be available by asof, <=180 seconds old at their declared reference, and pair/map source times within five seconds. These are explicit conservative offline policy bounds, not measured provider guarantees. GEX metadata if supplied must remain USD per 100% move; no GEX recomputation or map widening is performed. Input assertions are structurally/time/arithmetic checked, not independently authenticated by this program.

Macro facts require text, HTTPS sourceUrl, eventTime and receiptTime <=asof. Operator supplies verified factual records; absent records stay absent. No autonomous news summaries, fabricated calendar events or external AI calls.

Recorded archival cash-reference demonstration (no verified bar finality, recorded EM/projection or receipt-time claim):

```powershell
# Prior session artifacts are historical; restore owned archival bars for read-only inspection only:
py -B scripts/preserve_archives.py restore --key 'v2:data/forward_capture/rithmic_bars.sqlite3' --destination runtime/restored/rithmic-bars.sqlite
# Do not convert persisted forming/final observations into completed-session facts.
```

Reads one bounded SQLite mode=ro/query_only transaction, exact contract/minute window, LIMIT 391; independent SQL count/MAX/MIN verify archival observations. Stored Rithmic forming and final writes share this table with no finality flag, so no completion evidence is inferred from age/persistence. Writes only runtime/briefs/recorded-{contract}-2026-10-02.json with source HEAD/path/table/selection/extraction time and normalized hash. Receipt is inferred at minute close, not observed. It is a recorded archival-observation artifact, with completed-session levels unavailable; converting bars into a useful prep packet requires independently established per-bar completion evidence, sourced actual contract expiry and any desired options/quote inputs. Never infer missing market values from synthetic examples.

Shutdown follow-up: [READONLY-FOLLOWUP.md](runtime/legacy-shutdown/20261003T1629Z/READONLY-FOLLOWUP.md) identifies the forced futures-bar writer, chart relay and dashboard roles. Only the affected futures_bars.sqlite3 immutable main image quick_check passed; WAL was excluded, so WAL-inclusive integrity and final flush remain unverified. Original file hashes/metadata were unchanged. Task exports declare UTF-16 but contain UTF-8 bytes: future separately authorized restore must read as Unicode text or use a correctly encoded derived copy, preserving originals. Nothing automatically restores or restarts tasks.

Future schedules/provider/credential use/cloud publication/live ownership remain disabled and need separate authorization. Legacy source/data remain preserved. Parent independent review is next.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Entire expired-original-grant procedure/commands are historical; current owned bundle/bounded acceptance supersede that gate.

## Historical manual Schwab REST preparation (2026-10-03; current auth blocked)

Owner: new TradeDesk manual probe only, finite foreground execution, no scheduler/persistent feed. The existing legacy registry remains retired; no legacy launch/restore is needed. Current auth gate is expired existing access token. No refresh/storage occurs in this tool.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Following original-namespace auth-check/probe example is historical. Current consumers use native storage, not keyring; do not execute this block as a setup prerequisite.

With the independently installed interpreter with keyring (no source application imports):

```powershell
py -B scripts/schwab_probe.py --auth-check
# Only after the approved operator auth step and confirmation of usable existing grant:
py -B scripts/schwab_probe.py
```

Default probe is exactly QQQ/SPY x quote/history/options, maximum six requests, no retries, with source/receipt timestamps and metadata in unique ignored runtime/schwab evidence. It stops on any request/parser failure. No credentials/raw provider error bodies are printed or retained. It requests two days of unfiltered extended equity minute history; no cash-calendar gate. Results do not install feeds, publish market data, refresh auth, prove full_45d_80 coverage or certify streaming. No recorded raw-response evidence is retained in this slice. Real HTTP failures are sanitized and require independent bounded diagnosis; no automatic reconnect. Rollback is simply do not invoke this manual tool; offline desk is unchanged.

Action-time gate: operator approval and credential handoff required for refresh/persisting replacement token in existing Credential Manager; new OAuth grants, credential copying/new storage and scope expansion require separate approval. Never pass secrets in CLI arguments or chat. Full stock extended-hours through 19:00 Central and futures overnight acceptance remain outstanding.

Probe completion contract: exit 0 requires all six data responses parsed (or an unexpired metadata-only --auth-check); partial runs, auth gates and failures exit 2. Saved partial results remain explicitly incomplete. failureCategory is allowlisted and never raw error/body text. Quote ageSeconds is null for receipt-only timestamps or future quote/trade clock skew; provider timestamp age alone never proves current market freshness.

Manual Schwab probe ownership observation 2026-10-03 17:54-17:56 UTC: user renewed original auth manually, then TradeDesk finite foreground probe completed twice and exited, 12 bounded market-data requests total, no scheduler/subscription/persistent provider owner. Legacy registry remains unchanged; no task/process controls or restarts. Sanitized runtime/schwab/probe-20261003T175612959795Z.json records successful Saturday REST responses and unverified streaming/session/finality gates. Access expiresAt was 2026-10-03T18:23:12.137442+00:00; later manual calls must check existing token and stop on expiry, never refresh automatically. User mentioned Optimus Futures/possibly Ironbeam for later Rithmic identification; no Rithmic attempt yet.

> Historical (as of 2026-10-03), superseded by [current replacement](STATUS.md#provider-boundary). Historical capture/start example is not a request to execute. Saved export is offline; new capture uses owned native credentials and needs separately scoped approval.

## Finite Schwab capture and disconnected charts (saved export usable; new capture blocked)

Owner: scripts/capture_schwab.py, foreground/manual only. It takes the same OS lifetime runtime/phase4/ownership/schwab.lock as cooperating new-app recorders, before auth/calls; lock releases at exit. Observed 2026-10-03 18:07:27-18:07:31 UTC finite capture completed/exited. There is no scheduler/service/subscription or persistent provider owner; legacy retired registry unchanged.

```powershell
# Bounded authorized capture: six data-only GETs, existing unexpired access token, no refresh:
py -B scripts/capture_schwab.py
# After disconnect/expired auth: local read-only reopening, no credential or provider IO:
py -B scripts/capture_schwab.py --export-only
npm.cmd start
```

Choose Recorded Schwab capture in Source (QQQ or SPY). Last cursor includes Friday 18:59 Central observation in the accepted capture. Source time is candle start; receipt/unknown completion and gap scope are visible. SQLite normalized snapshots and separate latest state live under runtime/schwab/captures.sqlite; exported charts under runtime/schwab/datasets, never pinned fixtures. Caps: 16 unique captures, 8 MiB normalized capture, no deletion or automatic retention; stop on capacity. No new credentials or refresh maintenance. Export-only can rederive artifacts; it never contacts a provider. Snapshot transaction is all six responses or rollback, while chart files are individually atomic; failed export can leave one valid artifact and requires local re-export. Raw provider error text is not exposed.

Revert code changes to remove discovery; retained SQLite/export data stays in place, no deletion/legacy restore. Do not change legacy tasks, start V2/V3 workers or promote REST completion to prep/session facts. Verify new adapter/store scope and market-open completion before any future persistent integration.

Capture review corrections: duplicate capture retries do not update latest/receipt lineage; new unique observations use nondecreasing receipt order (commit order on equal receipts). Read-only export and repeated existing-identity save validate canonical semantic hash/content plus normalized interval/symbol/metadata before proceeding. Corrupt captures fail before export; do not rewrite their IDs or force latest pointers. Required REST availability/receipt/finality metadata and dataset provenance withhold session truth; damaged source requests retain the prior chart. Actual original archive remains preserved; correction work made no provider/auth calls.

## Bounded history sample (2026-10-03)

See docs/HISTORY_SAMPLE.md for owned storage, exact bounds/counts, guarded independence acceptance, rollback and deletion blockers. Current offline start/export uses only this repository. `py -B scripts/import_history_sample.py --export-only`; `npm.cmd run build`; `npm.cmd start` (127.0.0.1:8740). `py -B scripts/verify_offline.py --browser` uses independent Python/Node/installed Edge; no old environments or source databases.

Legacy-path extraction examples above are historical explicit reference operations, not prerequisites. Optional source audits now require explicit --source/--source-data or --v2/--v3 arguments. New SDK checks require independently installed async-rithmic==1.6.6 and explicit --sdk; Python Playwright suites require an independent installation. Manual Schwab paths use the configured owned bundle with user-operated bootstrap/quote/renewal acceptance; no legacy secret/config migration or fallback exists, and future provider work still requires action-time approval. Action-time authorization remains required for renewal/migration/provider calls. Do not invoke auth-check/capture during offline independence verification.
