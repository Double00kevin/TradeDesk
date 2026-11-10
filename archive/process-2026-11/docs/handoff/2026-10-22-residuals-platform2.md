# Handoff — `feat/residuals-platform2` (October 22, 2026)

Branch from main 6a1e265. Every remaining platform code item: runtime tools (install/update/remove/rollback from the desk,
API 2 beside API 1, per-tool budget, sandbox, live pick-up, hidden-panel release, study modules), asset adapters, server
observability in Diagnostics, F19.08 code (compact sizing, monitor/DPI recovery), Scanner universe/filters, Correlation
controls, Prep and Review panels, Important/Absolute Levels, the register "controls remain" rows, F08.03 settings/units and
the gamma panel's expiry on reopen. **Offline-verified only** (Node tests on the in-process fake DOM, an isolated acceptance
hub, and one Chromium check of the sandbox); no desk, Windows, monitor/DPI or recording acceptance.

## Visible outcome

- **Window → Manage runtime tools…** (also "Manage…" in a tool panel): install or update a tool from its `manifest.json` +
  `bundle.js`, as *untrusted* (default; always sandboxed) or *trusted*; activate any kept version, roll back, remove. Every
  version is kept in `runtime/tool-store/<id>/`; a tool installed earlier (and the old script's backup) is imported first as
  the original. Changes reach every open window within 3 s (at once in the window that made them) — no refresh.
- **Tool panel:** tools of API 1 (unchanged) and API 2 (declared channels `state`/`bars`/`quote`/`trades`, boolean/select
  settings, `report()`), a **Sandboxed** option (forced on for untrusted tools), a budget line (CPU ms/s, longest callback,
  over-budget frames, throttles, deliveries/s), and a tool stopped "over budget" or "not responding" with Restart.
- **Study modules:** a trusted tool of kind `study` adds studies to every chart's Studies dialog ("… (tool <id> <version>)").
- **Examples to try:** `tools/examples/flow-meter` (API 2 panel tool) and `tools/examples/bar-range` (study module).
- **Diagnostics:** a Server section (heap/RSS vs budgets, event-loop delay, stall log, sources, recorder, `server.log` tail
  with secrets redacted), hidden-panel releases, monitor recoveries, tool budgets and study modules.
- **Window → Compact sizing**; pop-outs clamped onto the visible monitors on restore; a DPI change re-lays out the workspace.
- **Hidden panels** (background tab or minimized pop-out) release their market/GEX watch after 30 s and take it again when
  shown (server snapshot).
- **Scanner:** universe (desk markets / my list / replay markets; Schwab movers "Scan these") and filters (min/max per column,
  sources, data letters, quality). **Correlation:** 15-minute sampling, time or last-N window, log/simple returns, missing data
  forward-fill / pairwise / complete with n per cell. The Correlation panel no longer fails to start (variable used before its
  declaration on main).
- **Prep** and **Review** panels (New menu).
- **Chart studies:** Important Levels, Absolute Levels, Delta % Highlight, Ratio Highlight, Bar POC, Delta Bar/CVD variants,
  Imbalance Tracker, Unfinished Auction, Market Statistics, On Candle Stats, Overlay Chart, Annotations Overlay, Text on Chart,
  E05 Profile Values; conventional studies' settings named in words with units and a "Units: …" hint.
- **Gamma panel** keeps the chosen expiry date when the workspace is reopened.

## Changes

| Area | Files |
|---|---|
| Tool store, catalog API 2, sandbox page, routes | `server/tool-store.mjs` (new), `server/catalog.mjs`, `server/tool-sandbox.mjs` (new), `server/hub.mjs` (routes below), `scripts/install-tool.mjs` (same store) |
| Tool host | `src/desk/panels/tool-panel.ts`, `src/desk/tools-api.ts`, `tools-budget.ts`, `tools-sandbox.ts`, `tools-live.ts`, `tools-manage.ts`, `tools-runtime.ts` (new), `src/core/tool-sandbox-boot.mjs` (new; the in-frame loader) |
| Study modules | `src/core/runtime-studies.mjs` (new), `src/core/studylib.mjs` (lookup), `src/desk/chart/study-defs.ts` (registration function, additive), `src/desk/tool-studies.ts` (new), `src/desk/panels/chart-panel.ts` (recompute on registry change) |
| Hidden release | `src/desk/hidden-release.ts` (new), `market-panel.ts`, `chart-panel.ts` and `gamma-panel.ts` watch holds, `frame.ts` |
| Diagnostics | `server/desk/observability.mjs` (new), `src/desk/panels/misc-panels.ts`, `src/desk/workspace.ts` |
| F19.08 | `src/desk/workspace-monitors.ts` (new), `workspace.ts`, `popout-placement.ts` (`noteRecovery`), `desk.css`, `main.ts` |
| Adapters | `server/desk/adapters.mjs` (new), `server/desk/service.mjs` (sim through the registry; registered sources accepted), `src/core/capabilities.mjs` (`declareSourceCapabilities`), `store.ts`, `context.ts` (picker lists adapter sources) |
| Scanner / correlation / prep / review / gamma | `src/desk/panels/scanner-panels.ts`, `src/desk/scanner-filter.ts`, `src/core/correlation.mjs`, `src/core/prep.mjs`, `src/desk/panels/prep-panel.ts`, `review-panel.ts`, `gamma-panel.ts` (expiry only) |
| Register studies | `src/core/registerstudies.mjs` (new, `REGISTER_STUDIES_VERSION` 1), `src/core/study-labels.mjs` (new), `chart-panel.ts` (units hint) |
| Docs | `docs/TOOLS.md` (new), `docs/ADAPTERS.md` (new), `docs/SCANNER.md` (new), `docs/DEFINITIONS.md` (new section), `docs/WORKSPACE.md`, `docs/STUDIES.md`, `docs/OPTIONS.md` |

**Server routes (all in `server/hub.mjs`, the desk's HTTP server; there is no `server/desk/hub.mjs`):** read-only
`GET /api/desk/observability` (405 for other methods, 404 without the desk), `GET /api/catalog/revision`, `GET /api/tools`,
`GET /tool-sandbox.html` (own CSP); write routes `POST /api/tools/install|activate|rollback|remove` — same-origin only, header
`X-TradeDesk-Tools: 1`, JSON, ≤ 2 MB; they write only `runtime/tools/<id>` and `runtime/tool-store/<id>`. `/tools/<id>/bundle.js`
now refuses an untrusted tool as a page script (`Sec-Fetch-Dest: script`). Not touched: replay-engine sources
(REPLAY_ENGINE_SOURCES), market.mjs, signals.mjs, chart.ts, dom/tape/mbo panels, pattern.mjs, alerts.mjs, PROJECT.md.

## Definitions and rules written (before the code)

- [DEFINITIONS § Residual register definitions](../DEFINITIONS.md#residuals-platform2): shared rules R1–R6; Important Levels,
  Absolute Levels, Delta % Highlight, Ratio Highlight, Bar POC, Delta Bar / CVD variants, Imbalance Tracker, Unfinished Auction,
  Market Statistics, On Candle Stats, Overlay Chart, Annotations Overlay, Text on Chart, E05 Profile Values, F08.03 settings and
  units — each with a hand-worked validation example.
- [TOOLS](../TOOLS.md): store and versions, live pick-up, API 1 / API 2 contract, sandbox, budget policy, study modules.
- [ADAPTERS](../ADAPTERS.md): adapter declaration and source interface, line types, conformance rules A1–A12, registration.
- [SCANNER](../SCANNER.md): universe, filters, correlation (hand-worked 7-interval example per missing-data mode), prep/review.
- [WORKSPACE](../WORKSPACE.md): monitor/DPI recovery (§3, five hand-worked cases), hidden-panel policy (§5, updated in place),
  server observability and redaction (§8), compact sizing (§10). [OPTIONS](../OPTIONS.md#expiry-reopen): expiry on reopen.

## Checks actually run

- `npm run typecheck`: 0 errors. `npm run build`: built (only the existing chunk-size warning).
- Full `npm test`: **1,042 tests, 1,030 pass, 12 fail** — exactly the 12 known guarded-environment failures (S02 ×2, S03 ×2,
  H08 ×2, M06, M07 ×2, A05 ×3). On main 6a1e265 (982 tests) my baseline run overlapped other test runs and also failed the 3 launcher/port tests
  (port collisions); those pass in both runs on this branch.
- New test files (hand-worked values in comments): `desk-residuals-tools` 18, `desk-residuals-studies` 20,
  `desk-residuals-panels` 7, `desk-residuals-workspace` 10, `desk-residuals-adapters` 5. Existing tests: none weakened;
  `tool-host-lifecycle`, `workspace-step10c` (tool panel API 1), `core` (catalog) pass unchanged.
- Reverted-change checks (each test fails with the change taken out): main's `catalog.mjs` → 4 tool tests fail (API 2,
  trust, routes, examples); main's `market-panel.ts` → the API 2 hidden-release test fails; the broker's register-before-open
  fix and the channel's first delivery were found by failing tests; the studies part broke its code in 13 places (all caught);
  main's `gamma-panel.ts` → the expiry test fails; main's `service.mjs` → the adapter desk-service test fails.
- Isolated acceptance hub (spawned, Node permission model): install route refuses a missing header, a foreign origin and
  non-JSON; install → catalog `sandboxed: true` and a new revision; an untrusted bundle is 403 as a page script and served as
  text; `/tool-sandbox.html` carries `sandbox allow-scripts`, `connect-src 'none'`, a script hash and `frame-ancestors 'self'`;
  remove keeps the version.
- **Chromium 141 (headless), `scripts/check-tool-sandbox.mjs`** against a real hub and the built `desk.html`: an untrusted tool
  in the real sandbox frame saw origin `null`; parent DOM, top location, localStorage, IndexedDB, cookies, fetch to the hub,
  a relative fetch, a WebSocket to `/ws`, a script import of another tool, `window.open` and an undeclared channel were all
  blocked; its own quote arrived; the desk page refused to load the untrusted bundle as a script. CPU isolation: see Limits.
- Command line: `npm run build:tool`, `node scripts/install-tool.mjs session-summary` twice (1.0.0, 1.0.1) and `--rollback`
  → 1.0.0 active, both kept (container `runtime/`, removed afterwards).
- Workspace part: a live smoke of `/api/desk/observability` on a temporary hub (GET report, POST 405).

## Items

| Item | State | What / why |
|---|---|---|
| Install / update / remove / rollback from the desk, versioned, originals kept | Done | `ToolStore`; Manage tools dialog; command line uses the same store |
| Tool API 2, versioned contract, API 1 still served | Done | catalog `hostApis [1, 2]`; API 1 context unchanged (existing tests pass) |
| Per-tool budget (CPU/frame, message rate), stated policy | Done | TOOLS §5; sandbox CPU is *reported by the frame* (forgeable); memory not enforced |
| iframe sandbox for untrusted tools | Done | Chromium check: DOM, storage, fetch, WebSocket, script import, pop-ups, undeclared channel all blocked |
| Live pick-up without refresh | Done | 3 s revision check + BroadcastChannel |
| Hidden panels release server subscriptions | Done | 30 s grace; API 1 tools, Scanner/Correlation, Alerts, Journal, Replay, Diagnostics exempt |
| Pluggable studies (registration API in runtime/tools) | Done | trusted study modules only |
| Asset adapters (documented interface, simulator reference) | Done | wired into DeskService; the hub passes no extra adapters (adding a source is code, not a runtime install) |
| Diagnostics: server log, stall log, heap, source health | Done | read-only route; heap is not post-GC (hub runs without `--expose-gc`) |
| F19.08 compact sizing, monitor clamp, DPI re-layout | Done | code only; no real monitor/DPI check |
| Scanner universe and filters | Done | |
| Correlation window, sampling, missing data | Done | plus the start-up crash fix |
| Prep / Review panels | Done | stored in this browser only |
| Important / Absolute Levels (definition + build) | Done | |
| Delta % Highlight, Ratio Highlight, Bar POC, Delta Bar / CVD variants, Imbalance Tracker, Unfinished Auction, Market Statistics, On Candle Stats, Overlay Chart, Annotations Overlay, Text on Chart, E05 | Done | new library studies beside the older built-in types |
| Overlay Symbol | **Left** | needs a second instrument's bars in the chart's draw path (`chart.ts`, another lane); scale mappings exist (10a) |
| F08.03 per-study settings / units | Done | labels and units only; keys, defaults, saved settings unchanged |
| F14.01 gamma expiry kept on reopen | Done | missing expiry → says so, nearest two shown |

## Limits

- Offline only: fake-DOM Node tests, an isolated acceptance hub and one headless Chromium run. No Windows, GPU Chrome, real
  monitors/DPI, Kevin's profile, recording or live check.
- **Sandbox and CPU:** in default headless Chromium the sandboxed frame shared the desk page's process — a 1.5 s busy loop froze
  the page (30 frames in 1.96 s); with `--site-per-process --enable-features=IsolateSandboxedIframes` it ran in its own process
  (90 frames during the loop) and the 3 s no-pong stop works. Kevin's Chrome is not checked. The sandbox protects data in both
  cases; it protects the desk's CPU only when the frame is isolated. A sandboxed tool's reported CPU can be falsified; the
  enforced limits there are message rate and responsiveness. Memory is not limited.
- Trusted tools and study modules run in the page: their callbacks are timed and a single call ≥ 250 ms (tools) / ≥ 50 ms
  (study compute) stops them, but an endless loop in trusted code hangs the page (that is what "untrusted" is for).
- Study modules are not Pattern Builder/alert inputs; a removed module's chart study is kept, off. The new register studies are
  not rule inputs either (`pattern.mjs`, another lane), and C6/C7 are not handled specially.
- Hidden release: Chrome may report a fully covered pop-out as hidden (released after 30 s, one snapshot when uncovered); Time &
  Sales redraws at a new pixel ratio only on its next change (`tape-panel.ts`, another lane).
- Adapters: alerts/journal still accept only rithmic/sim/schwab markets; saved replays of an adapter source are not restored;
  the hub does not load adapter code from `runtime/`.
- Prep/Review data lives in this browser's storage only; levels reach back only as far as the loaded tape.
- Observability heap figures are not post-GC.

## Desk checklist (≤ 10, on main after merge; 2026-10-12 replay where data is needed)

1. Window → Manage runtime tools…: install `tools/examples/flow-meter` (manifest.json + bundle.js) untrusted; open New → Runtime
   tool → Flow meter on ESZ6: it runs sandboxed (status, budget line); buy/sell/unknown volume move with the tape.
2. Install a second version (edit the version in a copy), then Roll back and Remove: the tool panel follows within 3 s without
   a refresh; the removed tool keeps its settings; Activate brings it back.
3. Chrome Task Manager while the sandboxed tool runs: does the tool frame appear as its own "Subframe" process? (Decides the CPU
   limit above.)
4. Install `tools/examples/bar-range` trusted; add "Bar range (tool bar-range 1.0.0)" to a chart; values = high − low.
5. Diagnostics: Server rows (heap/RSS, event-loop delay, stalls, sources) and the `server.log` tail with no tokens visible.
6. A DOM in a background tab > 30 s (no other panel on that market) shows released in Diagnostics; bring it forward: it refills,
   no doubled prints in Time & Sales.
7. Disconnect a monitor holding a pop-out and reopen the workspace: the pop-out lands on a visible screen; Compact sizing on/off.
8. Correlation panel opens (main threw); pairwise + 15-minute sampling shows n per cell; Scanner filters + "Scan these" survive
   a reload.
9. Important Levels (overnight on) and Profile Values (HVN/LVN) on the replay: PDH/PDL/ONH/ONL and prior POC/VAH/VAL agree with
   the session profile and draw the same after a seek.
10. Prep: save a plan; Review that session and open a trade's replay; Gamma: pick an expiry, reopen the workspace, still chosen.
