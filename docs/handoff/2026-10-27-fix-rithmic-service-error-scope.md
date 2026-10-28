# fix/rithmic-service-error-scope — a service error about one instrument no longer degrades the whole Rithmic source (Wave 1, desk)

Bridge (`scripts/rithmic_bridge/Worker.cs`), hub (`server/desk/service.mjs`, `adapters.mjs`), browser (`src/desk/store.ts`, Instrument stats panel) and `docs/LIVE_PROTOCOL.md`. **Risk class: high (provider bridge)** under the [operating policy](../../AGENTS.md#operating-policy): independent review of the exact head, then Kevin's one wave-level deployment decision. No replay-engine source changed (the lock test passes at v18); no study, budget or recording-format change; nothing recorded differently.

## Problem (October 25, 18:24 CT; `runtime\desk\server.20261025-182422.log`)
PLL-ADD subscribed `COMEX:HGZ6`, which Kevin's Rithmic depth entitlement (CME only) does not cover. The SDK sent two `ServiceError` alerts for it — `"get_order_book error : 13"` and `"The subscription to this instrument has been aborted. Dependent network services and/or data were not available. (mrv error : 13)"` — and the bridge turned each into the source status `S degraded service-error (market-data)`. Nothing but a relogin ever returns that state to `connected`, so the whole Rithmic chip stayed amber "degraded" until the desk restart, although the other eleven instruments flowed normally. The V1 milestone names a false source-health state as a defect that breaks real use ([PROJECT](../../PROJECT.md#v1-milestone)); STATUS listed it as the first Wave 1 desk item.

## Rule (TradeDesk's own; `docs/LIVE_PROTOCOL.md` "SE")
The SDK's `AlertInfo` carries `Exchange` and `Symbol` (checked by reflection on the R|API+ 13.7 assembly, read-only). A `ServiceError` alert with both filled is about that instrument — an aborted or refused subscription, a failed book request — not about the connection, whose state is given by `LoginComplete` / `ConnectionBroken` / `ConnectionClosed`.

- **Bridge:** such an alert is reported as `["SE", "EX:SYM", detail, message, code]` (detail `market-data` / `history` / `other`; text cleaned and bounded like a status alert's, login name replaced). The source state is unchanged. An alert naming no instrument degrades the source exactly as before.
- **Hub:** `SE` is that market's fact: kept on the market as `sourceAlert` (`{ detail, message, code, at }`), sent in its snapshot, one `[desk] rithmic COMEX:HGZ6 service-error (market-data): "…" (rp 13)` log line per change (a repeat is not logged again). The source status is untouched; the market's subscription state stays what the bridge acknowledged (the desk cannot tell from the text alone whether the subscription survived, and the October 18 depth refusal came while trades flowed). It is cleared when the market is subscribed again (a relogin re-sends every subscription; a new bridge process subscribes it again — the desk never marks it "refused" from an alert) or the bridge process ends. An `SE` for a key that is no desk market (an option a gamma board subscribed, an unknown symbol) is only logged.
- **Browser:** Instrument stats shows a "Provider message" row with the text, code and connection while the alert stands. The DOM already says "price book refused (rp N)" from the refused image, unchanged.
- **Adapter conformance:** `SE` is a known status line (like `S`); one without an `EX:SYM` key fails rule A2.
- Not recorded (a status, like `S`): replays and the recording format are unchanged.

## Changes
- `Worker.cs`: `Alert()` — `ServiceError` with `Exchange` and `Symbol` → `InstrumentAlert()` writes the `SE` control line; otherwise `Status("degraded", "service-error", …)` as before.
- `BridgeChecks.cs` (offline SDK-type checks, `build.ps1 -Checks`): three new checks — instrument alert on market data → `SE` with key, detail, text and code and no `S`; instrument alert on the history connection with no text → `SE` with null text; alert naming no instrument → `S degraded service-error` with the cleaned text and code.
- `service.mjs`: `handle()` routes `SE` to the new `instrumentAlert()`; `subscribe()` clears `sourceAlert`; `sourceState()` clears it with `bookRefused` when the bridge process ended; `snapshotMessage()` carries it.
- `adapters.mjs`: `SE` in `LINE_TYPES`; the line checker accepts it as a status and refuses one without a key.
- `store.ts`: `sourceAlert` from the snapshot. `misc-panels.ts`: the "Provider message" row.
- `docs/LIVE_PROTOCOL.md`: the `SE` row.
- New `tests/desk-service-error-scope.test.mjs` (3 tests, expected values by hand): hub-only lines (source stays connected and without alert text, the market carries the alert in its snapshot, the watching client is re-snapshotted, one log line per change, a code-only alert, an unwatched key, and a no-instrument alert still degrading the source); a fake bridge child (one refused instrument does not degrade the source, the alert is cleared by a relogin and by a new bridge process, which subscribes the instrument again); the adapter checker.

## Checks actually run (desk PC, separate worktree; no desk, provider, browser or live run)
- **Bridge compiled from the branch sources** with the Windows .NET Framework `csc.exe` into the session scratchpad (the SDK assembly read from the live checkout after its SHA-256 check; never executed against a server, never logged in): bootstrap exe, worker dll and `BridgeChecks.exe` all compile. **`BridgeChecks.exe`: ALL BRIDGE CHECKS PASSED — 34 checks, 3 new.**
- `node --test tests/desk-service-error-scope.test.mjs tests/desk-bridge-lifecycle.test.mjs tests/desk-oct18-fixes.test.mjs tests/desk-residuals-adapters.test.mjs tests/desk-replay-engine-lock.test.mjs`: **26 / 26 pass** (the engine fingerprint is unchanged at v18).
- `npm run typecheck`: clean. `npm run build`: built (the existing chunk-size warning only).
- A defect the tests caught before commit: a wrong expectation in my own test (a market subscribed through the bridge starts with `sourceAlert` `null`, not `undefined`); the code was right.
- The full `npm test` runs on GitHub CI for the PR (the gate); it was not run on the desk PC.

## Limits and what remains
- **Not seen live.** The bridge's alert fields are checked against the SDK's types, not against a live alert: Rithmic is expected to fill `Exchange` / `Symbol` for the mrv and `get_order_book` errors (the October 25 texts say "this instrument"), but if it sends a subscription alert with them empty, that alert still degrades the source as before — the old behaviour, not a new failure.
- **Install:** the bridge binary in `runtime\rithmic-live\bin` is rebuilt by `TradeDesk.cmd` at the desk start that installs this change (the installed one is dated October 21). A desk stop / start is needed, under Kevin's wave-level decision. **Installed October 27 at 20:42 CT (b6e9b16, after Kevin's decision; the launcher rebuilt the bridge at that start — exe and Worker.dll dated 20:42:57). Not yet seen live: the COMEX:HGZ6 check below is Wave 2 ([install handoff](2026-10-27-wave1-install.md)).**
- **Live check (Wave 2 window, any session, one job at a time):** add an instrument outside the entitlement (`COMEX:HGZ6`, as on October 25) with the desk connected; expected: the Rithmic chip stays green "connected", `server.log` shows one `[desk] rithmic COMEX:HGZ6 service-error …` line, the HGZ6 Instrument stats shows "Provider message … (rp 13)" and the DOM "price book refused (rp 13)", the other instruments keep flowing; then remove HGZ6. Record it as the evidence for this item.
- The reverse case — a `degraded — service-error` status that names no instrument — still has no way back to `connected` short of a relogin; no such alert has been observed (October 18 and 25 were both instrument errors). Left as it is, noted here.

## Independent review of 205cfc6 (October 27; a fresh reviewer that had not seen the author's reasoning)
No blocking finding. Resolved in the follow-up commit:
- **Should-fix — `docs/ADAPTERS.md` line-type contract omitted `SE`** while the conformance checker accepts it: added to the list of lines an adapter may emit.
- **Nit — "not a watched instrument" was wrong for an option a gamma board subscribed** (`gex.mjs` subscribes chain contracts without a desk market): the log suffix now reads "not a desk market"; LIVE_PROTOCOL and the test say so.
- **Nit — the "Provider message" row was undated:** it now ends with the alert's time (`· at 18:24:35`).

Left as they are, with the reason:
- The `SE` key is not bounded or cleaned like the message: it is `Exchange:Symbol` as the SDK gives it, JSON validity is guaranteed by the line writer's escaping, and the hub only matches it against its market ids or logs it.
- `Market` does not declare `sourceAlert` (a never-touched market reads `undefined`, a subscribed one `null`): `server/desk/market.mjs` is a replay-engine source, and declaring the field there would need an engine version bump for a cosmetic three-state → two-state change; the hub reads it with `?? null` everywhere.
- The GEX chain contracts' refused subscriptions were already dropped silently before this change (pre-existing, out of this item's scope).

## Independent review of 1d29534 (October 27; a second fresh reviewer)
No blocking and no should-fix finding; five nits. Resolved in the follow-up commit: ADAPTERS rule A3 names `SE` among the lines allowed before the first connected status (the checker already did); the "Provider message" row shows the alert's date and time, not the time alone (an alert can stand across trade dates); the Wave 1 plan line in STATUS is restored to main's text (the plan is updated only at the merge; this PR carries no STATUS bullet — its development-log bullet was added with the post-merge docs update, `docs/wave1-installed`). Noted, not changed: the commit message of 1d29534 says "24/24" focused tests where the run was 26/26 over five suites (the handoff and PR say 26); the PR body's "unwatched key" wording was corrected on GitHub.
