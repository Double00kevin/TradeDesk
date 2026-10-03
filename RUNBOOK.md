# Offline operator and developer runbook

From C:\Users\doubl\Projects\TradeDesk in PowerShell, with Node 22.12+:

```powershell
npm.cmd ci --offline --ignore-scripts --no-audit --no-fund
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd start
```

Open http://127.0.0.1:8740. This command starts only the offline hub; no providers exist here. Stop this foreground command with Ctrl+C. Never stop processes by broad name. TRADEDESK_PORT can select an unused port. Runtime is fixed to this new repository's runtime/ so the hub, installer, fixture and recovery scripts share one location; it never points to V2/V3.

The default dataset is the recorded slice if installed; otherwise explicitly labelled synthetic. Select source/timeframe, play/pause, step, reset, seek and fit. Source time is historical UTC, not current market freshness. Gaps are counted and marked without invented candles. The OHLCV readout describes the latest displayed bar; SMA 10 uses the displayed timeframe's bars, including the current partial aggregation bucket. Only the latest selected source response can replace the chart. NQ is the sole current instrument; changing source is not a futures contract roll.

## Consistent recorded fixture and recovery

Python 3.13 standard library is sufficient (no V2 modules imported):

```powershell
py -B scripts/extract_fixture.py --source C:\Users\doubl\Projects\TTD-V2\data\forward_capture\rithmic_bars.sqlite3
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

Missing fixture is not live-data failure. Bad fixture contracts fail loudly. No missing bar is fabricated. Keep backups and original histories. This release has no GEX, equities, ES, provider ownership, full-session acceptance or AI. Later live trials must use the separately authorized ownership/cutover runbook, never this offline launcher.

Runtime and generated QA artifacts are ignored by Git. STATUS.md records executed checks and evidence; no result is inferred from build success alone.

## Repeat Windows browser acceptance

With an already installed Python Playwright environment and Microsoft Edge:

```powershell
& 'C:\Users\doubl\Projects\TTD-V2\.venv\Scripts\python.exe' -B scripts/browser_acceptance.py
```

This reuses the installed test runner only; it imports no V2 application code and -B avoids bytecode writes. The script checks its port is free, starts/stops only its own node hub, blocks outbound page requests, builds only the independent tool, temporarily updates/restores that tool's source for the version demonstration, and records output/playwright/acceptance.json plus screenshots. It preserves the previous new-project layout in output/playwright/prior-layout.json, then leaves a reviewable recorded-chart/tool layout. It never launches live feeds or manages Windows tasks. A fresh host build must already exist. Simultaneous layout edits across multiple tabs are outside this release's acceptance.
