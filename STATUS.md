# Status and backlog

Phases 0–2 implemented and locally validated on Windows; awaiting parent/operator review. Independent local main repository at C:\Users\doubl\Projects\TradeDesk. No remotes, provider login, feed/task change, account access, paid service or cloud transmission.

## Acceptance evidence

Source-inspected: V2 main 54bfd8178b4249c6d47d4638c5d31fa783601bdc; V3 slice-2-rithmic-feed 6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4. Rechecked before implementation; original working-tree status remained V2 untracked Claude outputs/, V3 no changes. Git's global-ignore and V2 pytest-cache paths were inaccessible and not pursued.

Passed on 2026-10-03:
- Read-only recorded extraction: 240 NQZ6 minute bars, UTC 2026-10-02 00:00–03:59 (bounded overnight slice, not cash-session acceptance). One URI mode=ro/query_only transaction; no source application module import or database copy/checkpoint. Fixture remains ignored under runtime/fixtures.
- Normalized bars SHA-256: 2e6f7132f6a527c616c7423c840bdd598644069f6bbed583a2d80d9c5e183acc.
- Recovery: 39,786-byte JSON restored byte-for-byte; fixture SHA-256 528c4e50e2c1e003dcb9f084c6bf85530473724f2ba589b4596119b293113bd4. Recovery copy and validation, not multi-GB database restoration.
- npm.cmd ci --offline --ignore-scripts --no-audit --no-fund: independent dependency installation from local cached archives. Lock entries/integrities preserved from V2 lock; exact direct versions pinned. Fresh npm installation initially failed because metadata was uncached, then locked offline ci succeeded. No node_modules copied; no vulnerability audit claim.
- npm.cmd run typecheck: passed. npm.cmd test: all 5 unit/contract tests passed (independent SMA/OHLCV/gap expectations, dataset validity, ordered replay sequence/epoch and cleanup, dynamic catalog version/path validation).
- npm.cmd run build: host passed. npm.cmd run build:tool: independent bundle passed.
- Windows browser: installed Microsoft Edge via existing local Playwright Python environment; final 22 checks passed. Built-in Browser tools were unavailable; no browser/package download. Script launched/stopped only its own loopback offline hub.
- Browser evidence output/playwright/acceptance.json: recorded chart/price/source/UTC/quality; independent recorded SMA/close and displayed five-minute OHLCV/SMA; play/pause/step/reset/seek; timeframe/source changes; explicit synthetic missing minutes; 390px mobile/1440px desktop resize; tool add/configure/save/reload; independent summary high/low/net change/volume after step/seek/source changes; deliberately delayed out-of-order history response; independently built 1.0.0→1.1.0 update and rollback; missing placeholder; incompatible API rejection; failing callback containment; remove/persistence; hub-restart persistence; chart/replay/tool resource disposal; zero page errors/outbound page requests.
- Host build SHA-256 remained f4d638a2878af7e1b06880f8edf6548a89d67828bc470d9bb0d1bd2c0a663602 across the final complete Phase 2 demonstration. Final-run hub PID 6460 stayed unchanged through tool update/rollback; a later deliberate own-hub restart separately tested persistence.
- Visual QA: inspected output/playwright/desktop.png and mobile.png. Legible header/source labels, chart/control hierarchy, dark palette/SMA contrast, tool metrics/settings and responsive wrapping; no clipping/horizontal overflow. Code-native layout used because cloud image generation was outside approval.

Browser testing found and fixed two defects: pause updated the seek slider before its target was captured; focused setting remount triggered a duplicate change event and detached the tool panel. Parent review then identified a delayed source-response race and insufficient numeric browser assertions. Source selection now accepts only the latest generation/selected ID and invalidates pending results on disposal. The final race test waits until the newer source has loaded before releasing the older response. Added independently computed numeric OHLCV/SMA and summary assertions; final complete run passed.

Recorded five-minute check at cursor 80: O 30842, H 30847.75, L 30822.5, C 30828, V 456; SMA 10 = 30842.125 (display rounded to 2 decimals). Recorded summary at cursor 60/lookback 12: high 30864, low 30837, net change -1.25, volume 1236; synthetic cases separately verified before/after seek and source changes.

No live feed, tick replay, ES/equity integration, GEX correctness or full-session acceptance claimed. Current instrument is NQ only. Layout editing is a single-operator workflow; simultaneous tabs are not conflict-managed. Local tools are trusted same-origin code, not sandboxed. New backend capabilities may still require deployment.

All task-owned test hubs were stopped after verification. Generated screenshots, evidence, installed bundles and recorded/recovery datasets are ignored by Git and retained locally for review.

## One backlog

Current: parent/operator review of offline Phases 0–2. Next approved work would need its own bounded scope: ordered live pipeline, then NQ/ES/equity charts, vetted GEX, watchlist/confluence, operational session acceptance and explicit cutover. Then advanced order flow and structured-state AI.

No live, paid, cloud or remote Git work authorized. Original source datasets remain at their original locations.
