# `feat/platform-final` — plan batch 5: backup and recovery, recording provenance, expected-move calibration

Cloud session, October 23, 2026 (plan [section 3 row 5](2026-10-22-remaining-rows-plan.md#3-build-batches-class-a-26-rows)). Rows: **Backup and recovery**, **Preserved history and provenance**, **F14.05**, **E26**. Offline / container only — nothing here is desk acceptance. No replay-engine source, no own-study calculation and no PROJECT row state changed (`REPLAY_ENGINE_VERSION` and `OWN_STUDIES_VERSION` unchanged). No order, login, credential or provider action; Rithmic and Schwab were not contacted.

## Definitions written first

[docs/DEFINITIONS.md#platform-final](../DEFINITIONS.md#platform-final) (TradeDesk's own; Kevin may change them), each with a validation example that the tests reproduce:

- **P1 Desk-state backup and restore** — the desk-state set (settings, workspaces, saved replays, journal + imported originals + screenshots, alerts + log, rules, browser mirror, calibration ledger, provenance, tool store); what is never included (credentials, `control.token`, `desk/bin`, logs, process files, caches, temp files; recordings and chain captures only with `with-recordings`); backup layout and SHA-256 manifest; verification by scratch restore; restore refused while the desk runs, pre-restore backup of everything it could replace, `exact`; the browser mirror (layout with every chart's drawings, libraries, themes, preps, corporate actions) and how a restored copy is applied once.
- **P2 Recording provenance manifest and lineage** — writer log per segment (desk run id, pid, git commit, recorder format), day manifest (bytes, SHA-256, records, GAPs, quiet stretches, damage, missing hours, writer; provisional for the current UTC day), versions never overwritten, lineage with added / removed / changed and "altered after closure".
- **P3 Expected-move calibration** — observations from TradeDesk's own captures only: daily close to close (last capture 15:45–16:00 New York on consecutive sessions), 30-minute windows from 09:30; z = |ΔS| ÷ the desk's own expected move at the start capture; coverage at 1σ / 2σ with Wilson intervals beside 68.27 % / 95.45 %, scale ratio √mean z², median z; **insufficient sessions** until 20 daily pairs / 10 sessions + 100 windows (no coverage figures before); ledger survives capture retention.

## Built, per row

| Row | Files | What |
|---|---|---|
| Backup and recovery | `scripts/desk/backup.mjs` (new), `scripts/desk/TradeDesk.ps1` (verbs `backup`, `backup-verify`, `restore`), `server/desk/browser-state.mjs` (new), `src/desk/browser-state.ts` (new), `src/desk/main.ts`, `src/desk/workspace.ts` (no save while a restore is applied), `server/desk/service.mjs` (requests `browser-state-save/-load/-keep`, `browserRestore` in hello) | `TradeDesk.cmd backup <folder> [with-recordings]` (no default; folder must exist; never inside the runtime) → new `TradeDesk-backup-<UTC>` with `files/`, `manifest.json`, `verify.json` (scratch restore, n of n hashes equal; exit 2 on a mismatch). `restore <backup> [exact]` → refused while a desk answers on the port or when the backup does not verify; pre-restore backup to `runtime\backups\pre-restore-<UTC>` (verified); temp-and-rename writes; hashes re-checked; `desk/browser-restore.json` marker. Browser-kept state is mirrored by the main window every 30 s (when changed) and on close; a pending restore is announced in hello, applied once by the main window (its own keys kept first on the hub), stale windows refused. The acceptance page (`?acceptance=1`) never mirrors or applies. |
| Preserved history and provenance | `server/desk/provenance.mjs` (new), `server/desk/recorder.mjs` (one `onSegment` hook call when a segment file is created), `server/desk/service.mjs` (writer log wired; requests `provenance`, `provenance-build` with idle turns, one build at a time), `scripts/desk/provenance.mjs` (new CLI), `src/desk/platform-views.ts` (new), `src/desk/panels/replay-panel.ts` (Provenance button) | Writer log `runtime\desk\provenance\writers\<day>.jsonl`; manifests `runtime\desk\provenance\manifests\<day>.v<n>.json` (created with `wx`, never replaced) and `<day>.lineage.json`; hashes reused only when size and mtime equal the previous version (`rehash` to force); recordings only read (index sidecars read with `write: false`). Lineage view: `TradeDesk.cmd provenance [day|view|rehash]` and Replay panel → Provenance (build / check again per day). |
| F14.05 / E26 | `src/core/em-calibration.mjs` (new, pure), `server/desk/em-calibration.mjs` (new: captures → ledger `runtime\desk\em-calibration.json` → report), `scripts/desk/em-calibration.mjs` (new CLI), `server/desk/service.mjs` (request `em-calibration`), `src/desk/panels/gamma-panel.ts` (Calibration… button), `src/desk/platform-views.ts` | `TradeDesk.cmd em-calibration` and gamma panel → Calibration… show per capture key and horizon: insufficient sessions (have n of N) or coverage / intervals / scale ratio / median. The desk's expected move itself (`src/core/gex.mjs`) is unchanged. |

Acceptance harness: `scripts/acceptance/checks/platform-final.mjs` (new standalone suite `run.mjs --suite platform-final`: **PL-PROVENANCE**, **PL-BACKUP**, **PL-EMCAL**, expected side written from the documents and the files, no desk import; backup.mjs is run as the command under test), `scripts/acceptance/make-captures.mjs` (synthetic captures for container runs only), `scripts/acceptance/matrix.mjs` (three checks; rows Preserved history → + PL-PROVENANCE, Backup and recovery → PL-BACKUP, E26 → PL-EMCAL), `scripts/acceptance/run.mjs` (suite registered), `docs/ACCEPTANCE.md` regenerated. Docs: RUNBOOK (command table), STATUS (one bullet).

## Tests

New, all failing before (modules absent) and passing after: `tests/desk-backup.test.mjs` (5: P1 rules, the P1 validation 13 of 13 with independent hashes, damaged / edited backups refused, recordings only when asked + running-desk detection, CLI exit codes), `tests/desk-browser-state.test.mjs` (2: mirror → backup → restore → applied once with the drawing; stale window refused), `tests/desk-provenance.test.mjs` (4: P2 validation v1 → v4 incl. altered after closure and day removed; provisional growth; writer log through the real Recorder; git commit reading), `tests/desk-em-calibration.test.mjs` (5: the P3 hand example 1.259882 / 1.272480 / 1.303977, z 0.793725 / 1.964667 / 0, scale 1.223372, 30-minute 0.572364; Wilson; planning; ledger kept after captures are pruned), `tests/desk-platform-views.test.mjs` (2), `tests/desk-platform-hub.test.mjs` (2: the hub's real request path; a started desk writes the writer log), `tests/desk-launcher-platform.test.ps1` (17 checks, PowerShell 7.4 in the container: argument mapping, real backup / verify / restore / em-calibration through the launcher's own function, exit codes). `tests/desk-launcher-supervision.test.ps1` 29/29 and focus / metadata still pass with the changed `param` block.

Container: `npm run -s typecheck` clean, `npm run -s build` ok; full `npm test` 1279 tests: 1266 pass, 13 fail = the 12 known guarded-environment failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3) + the acceptance matrix test, which failed on a manual step over 140 characters that was shortened during the run (re-run: `tests/acceptance-harness.test.mjs` 17/17; replay-engine lock passes).

Container harness run (NOT acceptance): hub of this branch on a temp runtime (`TRADEDESK_DESK_RUNTIME`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790), headless Chromium from `/opt/pw-browsers`, `make-fixture.mjs --minutes 30 --instruments 3` (2026-10-12, 280,589 lines) + `make-captures.mjs` (SPY 25 sessions × 391 captures, QQQ 3 sessions every 5 min): `--suite platform-final` **3/3 PASS** (PL-PROVENANCE 3 files; PL-BACKUP 6 files, verify 6 of 6, restored equal 6; PL-EMCAL 390 observations planned = kept, 14 recomputed, SPY daily 24 pairs / 30-minute 325 windows reported, QQQ insufficient sessions); `--perturb all` → **3/3 FAIL** as intended (a hash, a listed file, z × 1.01). The UI was also checked by script: gamma panel → Calibration… table, Replay panel → Provenance lineage (screenshots in the session scratchpad only).

## Open items / notes for the PM

- **Kevin chooses the backup folder** (plan section 6): nothing is backed up until he names one; `TradeDesk.cmd backup <folder>`.
- **Calibration is data-gated:** "insufficient sessions" until ≥ 20 consecutive-session close captures per key (≈ 4 weeks of the desk's capture schedule) — the report fills by itself; nothing to run but `em-calibration`.
- **F14.05 matrix line not edited** (batch B4 changes it for the 1/252 formula fix in `platform.mjs:581`); when merging B4, add `PL-EMCAL` to F14.05's checks as on E26.
- Provenance manifests are built on request (CLI, Replay panel, PL-PROVENANCE), not automatically: hashing a whole day competes with start-up and replay work (batch 4's budgets). A scheduled build of the previous UTC day after the close is a small follow-up if wanted.
- The writer log starts with this install: earlier segments show writer "unknown (recorded before the writer log)".
- The browser mirror covers the main window's localStorage; a restore is applied when the main window next connects (it reloads once). Pop-out windows follow the main window after its reload.
- `tests/desk-launcher-stop.test.ps1` needs `node.exe` (Windows); it did not run in the container (unchanged by this batch).

## Desk commands for the PM (from `C:\Users\doubl\Projects\TradeDesk`, after merge and `TradeDesk.cmd` restart)

```
TradeDesk.cmd provenance 2026-10-12
TradeDesk.cmd provenance view
TradeDesk.cmd em-calibration
node scripts\acceptance\run.mjs --suite platform-final --channel chrome --day 2026-10-12
# when Kevin names the folder:
TradeDesk.cmd backup <Kevin's folder>
TradeDesk.cmd backup-verify <Kevin's folder>\TradeDesk-backup-<time>
```

PL-BACKUP only reads the desk runtime (its backup goes to a temporary folder and is deleted; its restores go to scratch runtimes; the refused restore is pointed at a scratch runtime too). PL-PROVENANCE writes the day's manifest under `runtime\desk\provenance` (intended desk state). A real restore on the desk is Kevin's call (stop the desk first).
