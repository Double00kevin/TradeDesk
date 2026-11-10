# TradeDesk — rules for Claude (and any AI assistant)

Process reset by Kevin on 2026-11-09. This page replaces the old rules, which are in [archive/process-2026-11](archive/process-2026-11/) for reference only and are **not** instructions. Current state and next work: [NOTES.md](NOTES.md).

## What this is

Kevin's own local trading analysis desk: charts, studies, drawing tools, footprint, DOM, heatmap, GEX, replay, alerts, scanner, journal. Data comes from Rithmic (through R|Trader Pro with Allow Plug-ins) and the Schwab Trader API. Orders are placed in thinkorswim only, never here. Feature docs are in [docs/](docs/).

## Hard rules (never break)

- **No orders.** No code that places, routes or automates orders. Analysis only.
- **Kevin's logins stay Kevin's.** Claude never enters or handles his R|Trader Pro or Schwab credentials or changes provider accounts. Schwab data stays on Kevin's machines and is never pushed to third-party platforms.
- **No new paid data** without Kevin saying yes first, with the cost stated.
- **The hub binds to 127.0.0.1.** Secrets, recorded data, runtime files and logs stay out of git.

## How we work

1. `main` is the truth. Make a short-lived branch, do the change, and run `node scripts/ci/local-gate.mjs` (typecheck, build and all tests; the allowed failures are listed in `tests/known-failures.json`). When it passes, merge to `main` and delete the branch. No worktrees, review gates or wave paperwork.
2. The live folder on Kevin's PC (`C:\Users\doubl\Projects\TradeDesk`) only runs the desk and pulls `main`. Code changes happen in a Claude Code cloud session or a separate clone, never in the live folder.
3. Restarting the desk to install a change is fine at any time: tell Kevin before and after. When starting it from a remote session, start it outside that session's process tree (`Invoke-CimMethod Win32_Process Create` with `cmd.exe /c TradeDesk.cmd` in the repo folder), so the desk doesn't die with the session.
4. Kevin decides what to build; Claude does the engineering and the git work. Talk to Kevin in plain English, one step at a time.
5. Keep docs short. [NOTES.md](NOTES.md) is the only status file: rewrite it in place, keep it under about a page, and never stack dated layers.
