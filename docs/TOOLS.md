# Runtime tools: install, API 1 and 2, budget, sandbox, study modules

TradeDesk's rules for tools installed at runtime (PROJECT F19.07, F17.04, "Runtime tool installation"). Written before the code
of `feat/residuals-platform2` (October 22, 2026). The tool panel itself (data context, saved settings, failure recovery) is
[WORKSPACE §7](WORKSPACE.md#tools); this file adds what a tool may ask for and how it is installed, limited and isolated.
Code: `server/tool-store.mjs`, `server/catalog.mjs`, `server/tool-sandbox.mjs`, `src/core/tool-sandbox-boot.mjs`,
`src/desk/tools-*.ts`, `src/desk/panels/tool-panel.ts`, `src/core/runtime-studies.mjs`.

<a id="store"></a>
## 1. Installed versions (install, update, remove, rollback — from the desk)

- **Store.** Every version ever installed is kept under `runtime/tool-store/<id>/<version>-<sha12>/` (`manifest.json`,
  `bundle.js`, `meta.json`: installed at, trust, how). Nothing in the store is overwritten or deleted by the desk.
  `runtime/tool-store/<id>/history.json` lists the activations in order (version key, at, action).
- **Active copy.** The version in use is copied to `runtime/tools/<id>/` (the folder the catalog has always read), plus
  `install.json` (version key, trust). So tools installed before this batch keep working unchanged.
- **Original kept.** The first time the store handles an id whose `runtime/tools/<id>` exists without `install.json` (a tool
  installed earlier, e.g. by `npm run install:tool`), that installed copy is first imported into the store as version
  `<version>-<sha12>` with `how: "original"`, trust `trusted`. A `runtime/tool-backups/<id>` copy (the earlier script's rollback)
  is imported the same way.
- **Install / update** (Manage tools → Install from files: the tool's `manifest.json` and `bundle.js`): validated as the
  catalog does (below); a version key already in the store with the same bytes is just activated; the same key with different
  bytes is refused ("version 1.2.0 is already installed with other contents; give it a new version"). The new version becomes
  active; the previous active stays in the store.
- **Rollback**: activates the version that was active before the current one (history), never deletes the current one.
  **Activate** any kept version is also offered.
- **Remove**: removes only the active copy (`runtime/tools/<id>`); the tool disappears from the catalog, its versions stay in
  the store (it can be activated again), and every panel keeps its saved settings ("not installed").
- Writes are atomic per folder (staging folder, then rename). The routes (`POST /api/tools/install|activate|rollback|remove`)
  accept only same-origin requests with the header `X-TradeDesk-Tools: 1`, JSON, at most 2 MB; the bundle at most 1.5 MB.
  `GET /api/tools` lists the store. The command line `node scripts/install-tool.mjs <id> [--rollback]` uses the same store.
- **Trust.** The installer chooses *trusted* (runs in the desk page, as every tool did before) or *untrusted* (default for
  installs from the desk: always sandboxed, §4). Originals and command-line installs are trusted.

<a id="live"></a>
## 2. Live pick-up (no refresh)

- The hub serves `GET /api/catalog/revision` — a hash of each tool folder's manifest, `install.json` and bundle size/time
  (file metadata only). Every open desk window checks it every 3 s while a tool panel or a study module exists; a desk action
  (install, activate, rollback, remove) also tells every window of this desk at once (BroadcastChannel `tradedesk-tools`).
- On a change, every tool panel reads the catalog again: a tool whose bundle changed restarts with its saved settings, a removed
  one shows "not installed" (settings kept), a newly installed one appears in the picker; study modules are registered again.
  Nothing else on the desk reloads.

<a id="api"></a>
## 3. Tool API — versioned contract

The host serves **API 1 and API 2** (`hostApis: [1, 2]` in the catalog). A manifest names one (`apiVersion`); any other is
refused with "Unsupported tool API n; host supports 1, 2".

**API 1 (unchanged).** Manifest: `id`, `title`, `version` (x.y.z), `apiVersion: 1`, `entry: "bundle.js"`, `delivery: "latest"`,
`settings` (≤ 8 numbers). The bundle exports `mount(context)` returning `{ destroy() }`. Context: `element`, `settings`, `signal`,
`getState()`, `subscribe(cb)`, `subscribeEvents(cb)`, plus the additive `market` (WORKSPACE §7). API 1 tools receive every
channel (they could not declare any), are exempt from the hidden-panel release (they may rely on data while hidden), and are
measured against the budget (§5) like API 2 tools.

**API 2.** Manifest additions:

| Field | Meaning |
|---|---|
| `apiVersion: 2` | this contract |
| `kind` | `"panel"` (default) or `"study"` (§6) |
| `subscriptions` | panel tools: the channels the tool may use, non-empty subset of `state`, `bars`, `quote`, `trades` |
| `sandbox` | `true`: the tool asks to always run sandboxed |
| `background` | `true`: keep its data while its panel is hidden (else the panel's subscriptions are released after 30 s hidden, as every market panel's, WORKSPACE §5) |
| `settings` | ≤ 8; `type` `number` (min/max/default), `boolean` (default) or `select` (`options` ≤ 20 strings, default one of them) |

Context (API 2): `api: 2`, `hostApis`, `element`, `settings`, `signal`, `market` (`id`, `instrument`, `source`, `tickSize`),
`getState()` (the API 1 snapshot, present only when `state` or `bars` is declared), `subscribe(channel, cb)` → unsubscribe,
`report(text)` (one status line, ≤ 200 characters, at most 2 per second), `budget()` (the tool's own measured use, read-only).
A channel not declared throws `channel "<name>" is not declared in the manifest`. Channels, all for the panel's own market only:

| Channel | Delivered | Rate |
|---|---|---|
| `state` | the API 1 snapshot at once, then on change | ≤ 1 per 250 ms |
| `bars` | each completed one-minute bar once, in order (API 1 `subscribeEvents` events) | ≤ 1 batch per 250 ms |
| `quote` | `{ bid, ask, last, bidSize, askSize, time }` (prices, not ticks; null when unknown) at once, then on change | ≤ 1 per 250 ms |
| `trades` | `{ prints: [{ time, price, size, side }], dropped }` — prints since the previous delivery (side 1 buy, −1 sell, 0 unknown; time µs exchange time); at most 5,000 per delivery, older ones `dropped` (counted) | ≤ 1 per 250 ms |

There is no channel for other panels, other markets, the hub or the workspace: a tool's data is what its declared channels
deliver for the market its panel shows (its symbol button / link group, never focus).

<a id="sandbox"></a>
## 4. Sandbox (untrusted tools)

- A tool runs **sandboxed** when it was installed untrusted, its manifest asks (`sandbox: true`), or its panel's
  "Sandboxed" option is on (offered for trusted tools; saved with the panel). Otherwise it runs in the desk page (trusted).
- Sandboxed = an `<iframe sandbox="allow-scripts">` (no `allow-same-origin`, forms, pop-ups, top navigation or modals) loading
  `/tool-sandbox.html`, which the hub serves with its own policy: `default-src 'none'; script-src 'sha256-…' blob:;
  style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; …`. Its origin is opaque, so it cannot read the desk's
  DOM, storage or other panels; `connect-src 'none'` blocks fetch/XHR/WebSocket, and the hub refuses an opaque (`null`) origin
  anyway; the hub also refuses to serve an untrusted tool's bundle as a script to the desk page (`Sec-Fetch-Dest: script`).
- The desk fetches the bundle text (same origin) and hands it, the settings, the market identity and the first state to the
  frame through a `MessageChannel` port transferred once with the start message. All further traffic uses that port only (no
  window messages are accepted after the start), so another frame cannot speak for the tool. In the frame the bundle is
  imported from a `blob:` URL and `mount(context)` gets the same context as in the page; `element` is the frame's body.
- The host side accepts only: `sub` (a declared channel), `unsub`, `ready`, `report`, `error`, `pong`. Anything else is counted
  and ignored. A `sub` for an undeclared channel is refused (`refused` reply with the reason) and counted.
- Removing the frame ends the tool (stop, failure, restart, panel closed).
- A panel moved to another window (pop-out, return) reloads its frame in the browser; the tool is then started again in the
  new frame with its saved settings (a fresh budget).

<a id="budget"></a>
## 5. Resource budget (every tool; measured and enforced)

Measured per tool, shown in the tool status and in Diagnostics (`cpu ms/s`, longest callback, over-budget frames, throttles,
deliveries/s, messages/s):

| Measure | Budget | Over budget |
|---|---|---|
| CPU per frame: time inside the tool's callbacks (delivery handlers; `mount`) summed per 16.7 ms frame window (`performance.now`) | **4 ms per frame** | an *over-budget frame* is counted. 3 over-budget frames within 1 s → **throttled**: deliveries are held for 1 s (state / quote / bars coalesce to the latest, trades accumulate, cap above), status "throttled" |
| One callback | **< 250 ms** | **stopped** at once ("over budget: one callback took n ms") |
| Throttles | **< 3 in 30 s** | **stopped** ("over budget: throttled 3 times in 30 s") |
| Host → tool deliveries | **≤ 20 per second** (all channels) | the excess is coalesced into the next second (latest kept; trades accumulated) |
| Tool → host messages (sandbox) | **≤ 50 per second** | the excess is dropped and counted; **> 200 in one second → stopped** |
| Sandbox responsiveness | ping every 1 s, pong expected | no pong for **3 s → stopped** ("not responding") and the frame removed |

- In the page, callback time is measured by the host around each call. In the sandbox the frame's own (host-written) loader
  measures and reports it with each pong; a sandboxed tool shares that realm and could falsify it, so for the sandbox the
  enforced, unforgeable limits are the message rate and the responsiveness; reported CPU is labelled "reported by the frame".
- A stopped tool shows the reason and "Restart tool"; a restart starts a fresh budget. Other panels are not affected.
- **Measured (Chromium 141 headless, `scripts/check-tool-sandbox.mjs`, October 22):** a sandboxed tool busy-looping 1.5 s.
  Default launch: the frame shared the desk page's process — the page drew no frame for those 1.5 s (30 frames in 1.96 s).
  With `--site-per-process --enable-features=IsolateSandboxedIframes`: the frame ran in its own process — the page drew 90
  frames during the 1.5 s, and pings keep running, so a stuck frame is stopped and removed at 3 s. Which one Kevin's Chrome
  does is a desk check (Chrome's Task Manager lists an isolated sandbox frame as its own "Subframe" row). When it shares the
  process, a sandboxed tool's long loop freezes the desk until it ends — the sandbox then protects data, not CPU.
- Limits not enforced: memory (the browser gives no per-script heap for same-process code; a sandboxed frame's heap is the
  browser's), and a trusted tool's infinite loop (it runs on the page's thread — that is why untrusted tools are sandboxed).

<a id="studies"></a>
## 6. Study modules (pluggable studies)

- A tool with `kind: "study"` (API 2, **trusted only** — a study runs inside the chart's drawing) registers studies: its
  bundle exports `register(host)` and calls `host.registerStudy(def)` (≤ 8 per tool). A study module installed untrusted is
  listed but not registered ("study modules must be installed trusted").
- `def`: `id` (`[a-z][a-z0-9]{0,23}`), `label` (≤ 80), `place` (`overlay` | `pane`), `input` (`bars` | `series`), `outputs`
  (`[[key, label]]`, 1–8), `units` (per output: `level`, `distance`, `volume`, `count`, `none`), `params` (as the study library:
  `[min, max, default, 'int'?]` or `{ options, default }`, ≤ 12), `compute({ bars, x, p, tickSize })` returning
  `{ <output>: (number | null)[] }` of the bars' length. Bars are copies (time `start` µs, `open/high/low/close` in ticks,
  `volume`, `buy`, `sell`, `trades`); the chart's own bars are never handed out.
- It appears in the chart's Studies dialog as `lib:rt.<tool>.<id>` ("<label> (tool <tool> <version>)") and draws through the
  library-study path (lines, pane, output styles, units). Its values are checked: wrong length or a non-number → the study shows
  the error, nothing drawn. A compute taking ≥ 50 ms is stopped for that chart until the module changes ("over budget").
- The hub loads the same trusted modules (`server/desk/rule-sources.mjs`, re-read on a catalog change), so a module study is also a Pattern Builder input and a study-alert study on the server (DEFINITIONS [B2](DEFINITIONS.md#rule-register-runtime)); untrusted modules never run in the hub.
- Removing or changing the module: its studies are unregistered (and registered again for a new version); a saved chart study of
  a module that is not installed is kept, off ("not available"), as any unknown study type.
