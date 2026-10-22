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

## 4. Replay panel late status

A Replay panel that should show an open replay (its saved group) shows it as soon as a status names that replay — also when
the status arrives after the panel's first look (reload with a slow first status, or a panel created before the desk's
hello). One pick-up at a time; the session's latest clock, state and speed are applied when its coverage arrives.

<a id="hidden-panels"></a>
## 5. Hidden-panel resource policy (`src/desk/frame.ts`)

- A panel in a background tab (Dockview visibility) does **no frame work**: its loop parks instead of being called every
  frame (before: every hidden panel ran its frame callback 60 times a second and read its size, which forces layout).
- It resumes within one watchdog check (250 ms) of being shown and draws the latest state.
- Data subscriptions are not changed: the panel's market data stays current while hidden, so showing it is immediate and
  nothing is re-requested. (Server-side subscription release for hidden panels is not part of this policy.)
- A hidden or minimized pop-out window's frames pause in the browser; the watchdog does not override that.
- The Inspector opened from a chart in a background tab: the chart brings its bars up to date without drawing, so the
  Inspector starts on the newest bar (before: on its hint text).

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
- Trusted local same-origin bundles are not sandboxed (AGENTS).

<a id="diagnostics"></a>
## 8. Read-only diagnostics

New → Diagnostics. Read-only (the only action copies the report as JSON to the clipboard; nothing is sent). Refreshed with
the 1 Hz status: server link; each source's state, reason and detail; the workspace name, file version, migration notes and
kept originals; every panel (type, window, drawing / hidden / stalled / placeholder, rebuilds, failures, accessible name, id);
runtime tools (state, starts, failures); pop-out position and size checks; the last replay rebinds.

<a id="identity"></a>
## 9. Accessible identity (F02)

Each panel host's accessible name is its title and its source state: "ESZ6 · Chart — CME:ESZ6, live Rithmic, data ready",
"…, waiting for data", "…, failed: <reason>" (refused subscription), "no instrument selected". Changes after the first are
announced politely (an `aria-live` region inside the host). Chart-internal accessibility (axes, values by keyboard) is not
part of this.
