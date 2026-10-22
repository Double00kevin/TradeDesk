# Workspace step 10c — `fix/workspace-step10c` (October 21–22, 2026)

Claude Code cloud session (wave 2), offline only: no desk, provider, login or credential action; no data spending. Built on
main 609d480. Rules written first: [docs/WORKSPACE.md](../WORKSPACE.md). PROJECT.md not edited (Claude updates rows at merge).

## Visible outcome

- **6C DOM blank after "Return to main" — mechanism found and recovered.** In Chromium on this desk build, closing a pop-out
  window leaves **every canvas** of the panels it returns (DOM, Time & Sales, both chart canvases) with a lost 2D context:
  `isContextLost()` is true, pixels read 0,0,0,0 however often the panel draws, resizing does not revive it and it is still
  lost 10 s later. That matches the Oct 12 report (data ready and updating, canvas unchanged, Center does nothing). The
  workspace now finds lost canvases (and frame loops that stopped while shown) 0.3 / 1.6 / 3.5 s after a panel moves and every
  5 s, confirms at a second look 0.5 s later, and **rebuilds the panel in place** from its settings — same id, link group,
  position and window, new canvases. In the container browser the returned DOM was rebuilt once and drew opaque pixels at its
  displayed size; no panel was left with a lost canvas.
- **Pop-out size shrink — one more shrink path closed.** A window confirmed "at" its size within the ±2 px tolerance used to
  save its measured size, so a browser rounding the content box down shrank it up to 2 px per reload. While a size intent
  exists (until the user resizes the window) the saved layout now keeps the requested size. The Oct 13 −16/−39 px path was
  already corrected by FIX12; whether Kevin's windows still shrink is for the desk check.
- **Replay panel late status.** A Replay panel whose open replay first appears in a status after the panel's own look now
  picks it up (once); before it stayed on "Open a replay".
- **Inspector from a chart in a background tab** starts on the chart's newest bar (the chart brings its bars up to date
  without drawing); before it started on its hint.
- **Workspace file version 3** with non-destructive migration (section 1 of the rules): v2 local autosave and named
  workspaces open unchanged; originals kept (v2 key never written; originals store in the browser; `<name>.v2-original` on the
  desk before a named v2 workspace is first saved over); newer/unknown files refused, never repaired.
- **Panel identity and placeholders.** An unknown panel type is a placeholder that saves exactly its settings and type
  (before: it silently became a chart and its settings were replaced at the next save). A panel that throws while starting
  shows the error and "Try again"; the rest of the workspace carries on.
- **Runtime tools in the desk (F19.07 / F17.04).** New → Runtime tool: any tool installed in `runtime/tools` (hub catalog,
  tool API 1) runs in a panel without a rebuild — the panel's own instrument (link group / symbol, never focus), saved
  settings, tracked subscriptions, failure recovery (stop, error, Restart tool; missing / refused / catalog down keep the
  settings; a changed bundle restarts). The installed `session-summary` tool runs on a desk market.
- **Hidden-panel policy (F19.08):** background-tab panels do no frame work (their loop parks; it resumes within 250 ms of
  being shown); data subscriptions unchanged.
- **Keyboard / focus (F19.08):** Ctrl+F6 / Ctrl+Shift+F6 next / previous panel (also in pop-outs and the Window menu);
  focus never changes data.
- **Read-only diagnostics:** New → Diagnostics: sources, workspace file/migration notes/originals, every panel's state
  (drawing / hidden / stalled / lost canvases / placeholder, rebuilds, failures, accessible name), tools, pop-out checks,
  replay rebinds; "Copy report" (JSON to the clipboard only).
- **F02 accessible identity:** each panel host is a named region: "ESZ6 · 5m footprint — CME:ESZ6, simulated data, data
  ready" / "…, waiting for data" / "…, failed: <reason>"; source changes are announced politely.

## Changes

| File | Change |
|---|---|
| `src/desk/workspace-file.ts` (new) | Version 3 format, `readWorkspace` (any version; refusals; notes), originals store, `<name>.v2-original`. |
| `src/desk/panel-host.ts` (new) | Panel host: create / placeholder / retry / rebuild, health (frame loops, lost canvases, hidden), accessible name. |
| `src/desk/panels/tool-panel.ts` (new) | Runtime tool panel and the desk adapter for tool API 1 (`minuteBars`, `toolSettings`, `toolRuntime`). |
| `src/desk/workspace.ts` | Hosts instead of bare panels; v3 save/read/migration; refusal keeps the current workspace; health checks and rebuilds; hidden marking; keyboard; diagnostics report; accessible sources; new kinds `tool`, `diagnostics`. |
| `src/desk/frame.ts` | Loop registry (last run, parked) and the hidden-panel park/resume. |
| `src/desk/popout-placement.ts` | `preserve` keeps the requested size while the size intent exists. |
| `src/desk/panels/replay-panel.ts` | Late-status pick-up (`pickUp`, one at a time). |
| `src/desk/panels/misc-panels.ts` | Diagnostics panel and `diagnosticsRows`. |
| `src/desk/main.ts` | Menus (Runtime tool, Diagnostics, Next/Previous panel), help text, original kept before saving over a v2 name, refusal message, originals list. |
| `src/desk/panels/chart-panel.ts` | `openInspector` calls `chart.syncNow()` first (1 line). |
| `src/desk/chart/chart.ts` | **One-line hook** `syncNow()` (public wrapper of the private `syncData`); unavoidable: bars are built only while drawing. Not a replay-engine source (`desk-replay-engine-lock` passes). |
| `docs/WORKSPACE.md` (new), `tests/desk-workspace-step10c.test.mjs` (new), this report, one STATUS bullet. | |

Not touched: dom-panel.ts, store.ts, server/desk/market.mjs, service.mjs, replay-engine sources, PROJECT.md, library.ts,
inspector-panel.ts (the Inspector fix needed the chart side only).

## Checks actually run (cloud container, Linux, Node 22)

- `npm run typecheck`: 0 errors. `npm run build`: 0 (the existing chunk-size warning).
- Full `npm test`: **746 tests, 734 pass, 12 fail** (746 = 729 + 17 new); the only failures are the 12 guarded-environment ones (S02 ×2, S03 ×2, H08 ×2,
  A05 ×3, M06, M07 ×2), the same 12 as untouched main 609d480 run first in this container (729 tests, 717 pass).
- New `tests/desk-workspace-step10c.test.mjs`: 17 tests, values worked by hand in its comments (v2 → v3 with unknown type,
  missing and orphan settings; refusals; originals; 2 px rounding over 4 reloads; placeholder/retry; accessible names; the
  closed-pop-out stall and rebuild; lost canvas; hidden park/resume; late status; hidden-tab Inspector 09:55 bar "Vol 51 ·
  buy 2 · sell 49"; minute bars 14:00 O 7873.00 H 7874.25 L 7872.50 C 7872.50 V 6 / gap at 14:01 / 14:02 V 5; the real
  session-summary tool: High 7874.25, Low 7870.00, Net −3.00 pt, Volume 11; events once in order; tool failure / restart /
  missing / catalog down; Ctrl+F6 order; diagnostics rows).
- Reverting one file at a time fails its test: `popout-placement.ts` → the 2 px test; `replay-panel.ts` → late status;
  `chart-panel.ts` → hidden-tab Inspector; `frame.ts` → the file (its exports). Existing tests unchanged; the 42 tests of the
  frame-loop, pop-out size/placement, replay retarget/speed/UI, Oct 21 fixes and step-4 workspace files pass.
- **Container browser check** (headless Chromium 1194, Playwright, an isolated hub on 127.0.0.1:8799 with its own desk
  runtime and the simulator only; the session-summary tool built and installed into the container's `runtime/tools`):
  14/14 — v2 autosave upgraded with a placeholder for an unknown type, v3 written with the placeholder's type and settings,
  v2 key byte-identical, original kept once; chart region name "ESZ6 · 5m footprint — CME:ESZ6, simulated data, data ready";
  background tab `stats` hidden while charts draw; Ctrl+F6 moved and focused without changing any market; the tool running on
  the simulated market; diagnostics showing version / migration / placeholder; DOM popped out and drawing; returned DOM rebuilt
  once (event "1 canvas(es) lost by the browser (after moving it)"), context not lost, pixel (38,38,38,255) at 430 px; no
  panel left with a lost canvas; no page errors. Before the rebuild existed, the same return left the DOM's context lost
  (pixel 0,0,0,0) and all four drawing panels' canvases lost after a pop-out/return each.

## Limits

- Offline only. No Windows, GPU Chrome, real monitor/DPI, Kevin-profile or recorded-replay acceptance. Whether Windows
  Chrome loses canvas contexts the same way (Oct 12: 6C DOM blank, RTY chart fine) is not measured; the recovery works either
  way because it acts only on a measured lost context or stopped loop.
- A rebuilt chart returns to its latest bars: charts do not save their horizontal view (existing F19.01 open item). A rebuilt
  DOM re-centres. Prevention (keeping contexts alive across a window close) is not attempted.
- Pop-out size: only the ±2 px rounding path is new; the native three-refresh / second-resize sequence remains unaccepted.
- Workspace originals of the local autosave and named workspaces are kept in this browser's storage (named: also on the desk
  as `<name>.v2-original`). Rolling back to an earlier build reads the v2 autosave as it was at the upgrade.
- Tools: API 1 only (the hub catalog accepts only 1); bundles are trusted, not sandboxed; no per-tool CPU/memory budget;
  a tool update is picked up on Refresh tools / a new tool panel, not by watching files.
- F19.08: compact sizing, monitor/DPI recovery and endurance are not part of this batch (acceptance wave). Hidden panels keep
  their server subscriptions.
- F02: panel-level identity only; chart-internal accessibility (axes and values by keyboard) is not done.
- Diagnostics: desk-side only; no server log / observability integration.
- The automatic health check uses `getContext('2d')` on panel canvases (the desk draws 2D only).

## Desk checklist (≤ 10, on the 2026-10-12 replay)

1. Pop out the 6C (or any) DOM, then close its window: within about 1 s the DOM should draw again in the main window
   (Diagnostics: "rebuilt 1×").
2. Same with a chart and a Time & Sales: each draws after its window is closed (a chart comes back at its latest bars).
3. Press F5 three times with pop-outs open: their sizes should stay as before (compare Diagnostics "Size …" rows).
4. Reload with a Replay panel showing an open replay: it should show that replay's clock without pressing Refresh.
5. Put a chart in a background tab, open "Inspector for this link group" from it: the Inspector starts on the newest bar.
6. Window → Open workspace → a named workspace saved before this build: it opens unchanged; Save it — "<name>.v2-original"
   appears in the list.
7. New → Runtime tool → Session summary on ESZ6: values update; change Lookback; reload — the tool and setting come back.
8. New → Diagnostics: sources, file version 3 (upgraded from 2), every panel "drawing" or "hidden".
9. Ctrl+F6 cycles panels in the main window and in a pop-out; no panel changes instrument.
10. Background tabs: Task Manager CPU of the desk tab should not grow with the number of hidden panels (rough check).
