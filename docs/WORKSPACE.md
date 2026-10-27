# Workspace rules (desk)

TradeDesk's own rules for the desk workspace: its file, panel identity, pop-out windows, failure handling, hidden panels,
keyboard, runtime tools, diagnostics and accessible identity. PROJECT rows F19.01, F19.03 (workspace file), F19.07, F17.04,
F19.08 (code parts), F02 and "Read-only diagnostics". Written before the code of `fix/workspace-step10c` (October 21, 2026).
Chart templates, indicator configurations, drawing styles, presets and shortcuts are a separate store
([CHART](CHART.md#workspace-objects), `src/desk/library.ts`); nothing here reads or writes them.

<a id="file"></a>
## 1. The workspace file (`src/desk/workspace-file.ts`)

- One JSON object per workspace: the local autosave (this browser) and each named workspace (desk server,
  `runtime/desk/workspaces/<name>.json`).
- **Version 3** = version 2 plus `format: "tradedesk.desk-workspace"`, `savedAt`, `kinds` (panel type by panel id) and,
  when it was upgraded, `migratedFrom: { version, at }`. `layout` (Dockview), `states` (panel settings by panel id) and `name`
  keep their version-2 meaning, so an earlier desk build can still open a version-3 file.
- **Reading** (any version): refused, never repaired — not an object; a `format` other than ours; version > 3 (a newer
  desk; the file is left unchanged); version 1 (the earlier proof workspace); no `layout.grid`. A file without a version is
  read as version 2.
- Reading never changes its input. The working copy holds the settings of every panel in the layout; a panel with no saved
  settings uses its creation settings (layout params); saved settings with no panel are left out of the working copy (the
  original keeps them). Each is listed as a migration note (Diagnostics).
- **Originals are kept, not overwritten.**
  - Local autosave: version 3 is written to `tradedesk.desk.workspace.v3`. The pre-v3 key `tradedesk.desk.workspace.v2`
    is read only when there is no v3 autosave yet, and is never written: it stays the original.
  - Every original read as an older version is also kept once per key in this browser (`tradedesk.desk.workspace-originals.v1`,
    keys `local` / `named:<name>`; the first original of a key is never replaced; at most 20, oldest dropped). A local file
    that cannot be read is kept there too before the default layout is used.
  - A named workspace read as version 2: before its name is first saved over, the original is saved on the desk as
    `<name>.v2-original` (unless that name exists). If that save fails, nothing is overwritten.
  - Window → Open workspace lists the originals kept in this browser; opening one does not change it.
- Opening a named workspace that is refused leaves the current workspace as it is and says why.

<a id="panels"></a>
## 2. Panel identity, placeholders and rebuilds (`src/desk/panel-host.ts`)

- A panel's id (Dockview's, `p-<kind>-<time>-<n>`) is its identity for its whole life: settings, link group, position,
  pop-out window intents and replay rebinds are keyed by it. Nothing below changes an id.
- **Unknown panel type** (a workspace from a desk with more panel types, or a removed type): a placeholder that says so.
  It saves exactly the settings it was given and its type (before: it silently became a chart, and the next save replaced
  its settings with a chart's).
- **A panel that fails to start** (its code throws): a placeholder with the error and "Try again"; the workspace and the
  other panels carry on; its settings are saved unchanged.
- **A panel whose settings cannot be read** at save time keeps its last saved settings.
- **Lost canvases (the 6C DOM mechanism).** Measured in Chromium on this desk build (container, October 22): when a pop-out
  window is closed, every canvas of the panels it returns (DOM, Time & Sales, both chart canvases) reports
  `getContext('2d').isContextLost()` and stays blank (pixels 0,0,0,0) however often the panel draws; resizing the canvas does
  not revive it, nothing restores it after 10 s. Only new canvases draw. A panel with a lost canvas is stalled, shown or
  hidden, and is rebuilt (below). Checked 0.3 s, 1.6 s and 3.5 s after a panel moves and every 5 s; a second look 0.5 s
  later must agree. Whether Kevin's Windows Chrome (GPU) loses contexts the same way in every case is not measured: the
  October 12 6C DOM stayed blank, an RTY chart did not.
- **Stalled panel.** Shown means: not in a background tab, its window visible (`document.visibilityState`), and a size
  above zero. A shown panel with frame loops none of which ran for 1.5 s is stalled; it must still be stalled at a second look
  500 ms later (a long task delays every loop at once, then they run). A stalled panel is **rebuilt in place**: its code is
  started again from its current settings (same id, link group, position, window). A rebuilt chart keeps its saved settings
  (bar type, studies, manual price scale) but not its horizontal view, which charts do not save yet (F19.01 open item).
  At most 3 automatic rebuilds per panel in 10 minutes; after that it is reported only (Diagnostics, console). The frame
  loop's own window watchdog (FIX3) remains the first line for a loop left in a closed window.
- A rebuilt panel is created in the main window's document (every panel is; Dockview then moves its element).

## 3. Pop-out windows

- Position and size intents: [popout-placement.ts](../src/desk/popout-placement.ts) (FIX3–FIX12 rules, unchanged).
- **Size (correction):** while a size intent exists — from restoring or popping out, until the user resizes the window — the
  saved layout keeps the **requested** content size, also once the window is confirmed at it. Confirmed allows ±2 px; saving
  the measured size let a browser that rounds the content box down (fractional display scaling) shrink the window by up to
  2 px per reload. A user resize of more than 2 px replaces the intent (saved as the window reports it).

<a id="monitors"></a>
### Monitor and DPI recovery (F19.08 code; `src/desk/workspace-monitors.ts`; batch `feat/residuals-platform2`)

- **When.** Each pop-out window, once it has opened and its size check has run (after `fitSize`), is compared with the
  visible monitors. Screens: the work areas listed by the browser when the window-management permission is granted; without
  it, only the work area of the screen the window is on (`screen.availLeft/availTop/availWidth/availHeight`) — the browser
  itself keeps a window it opens without the permission on a connected screen.
- **Rule** (`clampToScreens(rect, screens)`, outer window rectangle, CSS px; title-bar strip `TITLE_STRIP_PX` = 40 px,
  reachable width `MIN_VISIBLE_PX` = 100 px):
  1. Target screen: the one with the largest overlap with the window; when none overlaps, the nearest (distance from the
     window's centre to the screen's rectangle).
  2. Oversize: width and height are reduced to the target's work area; a reduced window is then moved so it lies wholly
     inside it.
  3. Reachable: a window whose title-bar strip (its top 40 px) lies on some screen with ≥ 100 px of its width, top edge not
     above that screen's top and not lower than 40 px above its bottom, is **kept where it is** (partly off-screen is fine).
  4. Otherwise it is moved onto the target: left/top clamped to [screen left/top, screen right/bottom − window size].
- **Examples** (work area A = 0,0 1920×1040; the left monitor B −1920,0 was disconnected):
  window −1294,100 800×600 → no overlap, nearest A → moved to 0,100 800×600 · window 100,50 2500×1200 on A → 1920×1040 at
  0,0 · window 1700,200 800×600 → 220 px of its title bar on A → kept · window 1860,200 800×600 → 60 px → moved to 1120,200 ·
  window 100,−30 800×600 → title bar above A → moved to 100,0.
- **Originals kept.** The recovery moves the window only (`moveTo` / `resizeTo`); the layout's intended position stays the
  pop-out's placement intent (section 3; marked "monitor not connected", also when a check had confirmed it), so the saved layout keeps the original position until the user moves the window
  themselves, and Window → Allow pop-outs on all monitors places it back once that monitor is connected. Each recovery is
  logged (console) and listed in Diagnostics. A size reduced for an oversize window becomes its saved size (section 3: a
  size change after the check replaces the requested one), since no connected monitor can show it larger.
- **DPI change.** A change of `devicePixelRatio` in the main window or a pop-out (a `matchMedia('(resolution: Xdppx)')`
  change: moved to a monitor with another scale, or the scale changed) re-lays out the workspace (Dockview layout at its
  current size) and sends a `resize` event to that window, so panels that size their canvases from the pixel ratio redraw
  at the new one (chart, DOM, gamma, scanner, composite, journal, backtest read it each frame). Logged and counted in
  Diagnostics. Time & Sales redraws at the new ratio on its next data or size change (its redraw key is in another lane).

## 4. Replay panel late status

A Replay panel that should show an open replay (its saved group) shows it as soon as a status names that replay — also when
the status arrives after the panel's first look (reload with a slow first status, or a panel created before the desk's
hello). One pick-up at a time; the session's latest clock, state and speed are applied when its coverage arrives.

<a id="hidden-panels"></a>
## 5. Hidden-panel resource policy (`src/desk/frame.ts`, `src/desk/hidden-release.ts`)

- A panel in a background tab (Dockview visibility) does **no frame work**: its loop parks instead of being called every
  frame (before: every hidden panel ran its frame callback 60 times a second and read its size, which forces layout).
- It resumes within one watchdog check (250 ms) of being shown and draws the latest state.
- **Server subscriptions (batch `feat/residuals-platform2`).** A panel is *hidden* while it is in a background tab, or while
  the pop-out window holding it is hidden or minimized (`document.visibilityState` of a pop-out; the main window's own
  visibility does not count). After it has been hidden for `HIDDEN_RELEASE_MS` = **30 s** (checked every second) it releases
  its market watch and its gamma (GEX) watch: the desk's reference count drops, and when no other panel of this browser
  watches that market the server is sent `unwatch` (`gex-unwatch`) and stops sending it. A panel shown on the same market
  keeps the subscription (counts are per market). Shown again, the panel watches again at once: the server sends a full
  snapshot, which replaces the market's state in the browser (the same path as a reconnect: `resets` changes and every panel
  of that market rebuilds from it), so nothing is doubled or lost — the server keeps the market, its recording and alerts
  all the time (server-side alerts, recorder and replay do not depend on a browser watch).
- Applies to every panel bound through the shared market binding (DOM, Time & Sales, MBO, Session stats, Signals, Gamma,
  Composite, Backtest, Sessions, Prep, Review) and to charts (market and GEX watches). **Exempt:** runtime tool panels (a tool
  may need continuous data; the tool host decides), Scanner / Correlation lists (their own watches), Alerts, Journal, Replay
  and Diagnostics (no market watch).
- A hidden or minimized pop-out window's frames pause in the browser; the watchdog does not override that.
- The Inspector opened from a chart in a background tab: the chart brings its bars up to date without drawing, so the
  Inspector starts on the newest bar (before: on its hint text).
- Limit: Chrome may report an occluded (fully covered) pop-out as hidden; such a window then releases after 30 s and takes
  one snapshot when uncovered.

<a id="keyboard"></a>
## 6. Keyboard and focus

- Ctrl+F6 / Ctrl+Shift+F6: next / previous panel in the workspace's order (groups, then tabs), wrapping; also in pop-out
  windows and in the Window menu. The panel is activated and focused.
- Focus never changes data: activating or focusing a panel does not change any panel's instrument, link group or tool context.
- Panel hosts are focusable regions (`role=region`, `tabindex=-1`) named as in section 9.

<a id="tools"></a>
## 7. Runtime tools (`src/desk/panels/tool-panel.ts`)

- Installed tools are those in the hub's `/api/catalog` (`runtime/tools/<id>`, manifests validated by `server/catalog.mjs`,
  tool API 1); bundles load from `/tools/<id>/bundle.js?sha=…`. Installing, updating or removing a tool needs no desk rebuild
  and no static registry: New → Runtime tool, choose it, or Refresh tools.
- **Data context:** the tool panel's own instrument, through its own link group or symbol button. A focused chart never
  retargets a tool. A changed instrument restarts the tool with the new context.
- **API 1 served from the desk market:** `getState()` gives one-minute bars built from the market's tape (bar start in epoch
  seconds, prices from ticks; minutes without trades are absent and listed in `gaps` as `{ after, missing }`);
  `subscribe` delivers store changes, at most one per 250 ms; `subscribeEvents` delivers each completed minute bar once, in
  order, with a sequence and an epoch that changes when the market's state is reset. `dataset.kind` is `live`, `replay` or
  `synthetic`. `context.market` (id, instrument, source) is additive.
- **Saved settings:** validated against the manifest (whole numbers in [min, max]; else the default), saved with the panel.
- **Failure recovery:** a tool that throws while loading, mounting or in a callback is stopped — its subscriptions removed,
  its abort signal fired, `destroy()` called — and shows the error with "Restart tool"; other panels are unaffected. A tool not
  installed or refused by the catalog says which, and keeps its settings. A bundle whose sha changed is restarted on the next
  catalog read. The catalog being unavailable is shown with a retry; nothing is lost.
- Trusted local same-origin bundles are not sandboxed (AGENTS). Since `feat/residuals-platform2`: install / update / roll back /
  remove from the desk with every version kept, tool API 2 beside API 1, a per-tool resource budget, an opaque-origin sandbox
  for untrusted tools, live pick-up without refresh and study modules — [TOOLS](TOOLS.md).

<a id="diagnostics"></a>
## 8. Read-only diagnostics

New → Diagnostics. Read-only (the only action copies the report as JSON to the clipboard; nothing is sent). Refreshed with
the 1 Hz status: server link; each source's state, reason and detail; the workspace name, file version, migration notes and
kept originals; every panel (type, window, drawing / hidden / stalled / placeholder, rebuilds, failures, accessible name, id);
runtime tools (state, starts, failures); pop-out position and size checks; the last replay rebinds.

- **Server observability (batch `feat/residuals-platform2`).** Read from `GET /api/desk/observability` (hub; GET only,
  every other method 405; `server/desk/observability.mjs`), every 5 s while a Diagnostics panel is open, and shown under
  "Server": hub process (pid, uptime), memory (heap used / total / V8 limit, RSS, external) against the hub budgets
  (DEFINITIONS#budgets: heap 2.0 GB, RSS 3 GB) — values are as of the request, **not post-GC** (the hub does not run with
  `--expose-gc`); event-loop delay over the last interval (p50 / p99 / max, `monitorEventLoopDelay`); the stall watch (threshold,
  the last 20 stalls with what was running); each source's state, reason and detail as the server holds them; recorder
  counters; each connected window's JS heap as the window reports it once a minute ("Window heap": used, peak, growth per hour
  since the connection, against DEFINITIONS' 1 GB main / 512 MB child budgets; `src/desk/window-memory.ts`, Chrome's
  `performance.memory` — the main window's figure is its renderer's, shared with its pop-outs; the hub also logs one line per
  window every 30 min, October 27); and the last 200 lines of `runtime/desk/server.log` and 50 of `server.err.log` (at most 256 KB read from each
  file's end). Lines are **redacted** before they leave the hub: any `token`, `password`/`passwd`/`pwd`, `secret`, `api key`,
  `authorization`, `access_token`, `refresh_token`, `client_secret`, `credential` value (`key=value`, `key: value`, JSON
  `"key":"value"`), `Bearer …`, and runs of ≥ 32 base64/hex characters become `[redacted]`. Credential files and any other
  path are never read. A missing log is reported as "not written yet".

<a id="identity"></a>
## 9. Accessible identity (F02)

Each panel host's accessible name is its title and its source state: "ESZ6 · Chart — CME:ESZ6, live Rithmic, data ready",
"…, waiting for data", "…, failed: <reason>" (refused subscription), "no instrument selected". Changes after the first are
announced politely (an `aria-live` region inside the host). Chart-internal accessibility (axes, values by keyboard) is not
part of this.

<a id="compact"></a>
## 10. Compact sizing (F19.08 code; batch `feat/residuals-platform2`)

Window → Compact sizing (on/off, saved in this browser as `tradedesk.desk.density.v1`, applied to the main window and every
pop-out). Compact: the desk font is 11 px instead of 12 px, the menu and status bars 24 / 20 px instead of 30 / 22 px, panel toolbars 22 px instead of 30 px, Dockview tabs 22 px
instead of 26 px, toolbar gaps and paddings are halved and small buttons are 20 px high. Panel content (charts, DOM rows) keeps its own sizes and
settings; nothing in the workspace file changes, so a workspace opens the same in either density.
