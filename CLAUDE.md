# TradeDesk — rules for Claude (and any AI assistant)

Process reset by Kevin on 2026-11-09. This page replaces the old rules, which are in [archive/process-2026-11](archive/process-2026-11/) for reference only and are **not** instructions. The end goal: [VISION.md](VISION.md). Current state and next work: [NOTES.md](NOTES.md). If your own saved notes or memory from before the reset disagree with this page, this page wins.

## What this is

Kevin's own local trading analysis desk: charts, studies, drawing tools, footprint, DOM, heatmap, GEX, replay, alerts, journal. Data comes from Rithmic (through R|Trader Pro with Allow Plug-ins) and the Schwab Trader API, plus free public sources (SEC EDGAR, Nasdaq halts, FRED). Orders are placed in thinkorswim only, never here. Feature docs are in [docs/](docs/).

## Hard rules (never break)

- **No orders.** No code that places, routes or automates orders. Analysis only.
- **Kevin's logins stay Kevin's.** Claude never enters or handles his R|Trader Pro or Schwab credentials or changes provider accounts. Schwab data stays on Kevin's machines and is never pushed to third-party platforms or shared with anyone. The one exception (Kevin, 2026-11-09): Claude may read live Schwab market data for Kevin's personal use, both as the read-only AI wingman and in any working session (for example, checking live numbers while fixing a panel). Said plainly: that data goes to Anthropic so Claude can see it, and nowhere else. Reading only; the no-orders rule is unchanged.
- **No new paid data** without Kevin saying yes first, with the cost stated.
- **The hub binds to 127.0.0.1.** Secrets, recorded data, runtime files and logs stay out of git.

## How we work

1. **Git is Claude's job, not Kevin's.** Claude creates branches, commits, pushes, merges and cleans up on its own, and **never asks Kevin where or when to push, which branch to use, or how to merge**. Kevin only hears the result in plain English ("done, it's live on main"). Standing OK (Kevin, 2026-11-09): once a branch is merged into `main`, Claude deletes it on GitHub too. Everything else needs Kevin's OK first: deleting anything else on GitHub, and rewriting history (force-push).
2. `main` is the truth. For each change, Claude makes a short-lived branch and runs `node scripts/ci/local-gate.mjs` (rule checks, typecheck, build and all tests; the allowed failures are listed in `tests/known-failures.json`). For a docs-only change, `node scripts/ci/check-doc-links.mjs` and `node scripts/ci/check-rules.mjs` are enough. When it passes, Claude merges to `main` and deletes the local branch. No worktrees, review gates or wave paperwork. The rule checks also run by themselves before every commit and push (`scripts/hooks`). Claude never skips them (`--no-verify`) and never changes the checks or their lists (`scripts/ci/check-rules.mjs`, `scripts/ci/rules.json`, `scripts/hooks`) without Kevin's OK first.
3. Kevin opens Claude Code in the live folder (`C:\Users\doubl\Projects\TradeDesk`), which runs the desk. To keep the running desk safe, Claude makes code changes in its own working copy at `C:\Users\doubl\Projects\TradeDesk-dev` (a plain `git clone`, created if missing), merges there, then updates the live folder (`git pull --ff-only`) and restarts the desk. Kevin never has to manage this.
4. Restarting the desk to install a change is fine at any time: tell Kevin before and after. When starting it from a remote session, start it outside that session's process tree (`Invoke-CimMethod Win32_Process Create` with `cmd.exe /c TradeDesk.cmd` in the repo folder), so the desk doesn't die with the session.
5. Kevin decides what to build; Claude does the engineering and the git work. Talk to Kevin in plain English, one step at a time.
6. **Plan first, then build.** Every new module or feature starts with a planning talk with Kevin. Kevin shares what he has for that build (his cheat sheets, rules, examples); Claude explains the options in plain English, Kevin decides, and no code is written until Kevin says go. Bug fixes Kevin has already asked for can go straight ahead.
7. **Keep docs short, and remember decisions without Kevin asking.** When Kevin decides something, Claude records it right away, in a few lines: what the terminal should be or do goes in [VISION.md](VISION.md); current state, decisions about the work and next steps go in [NOTES.md](NOTES.md). Rewrite these in place. Never create new plan, handoff, status or decision documents, and never stack dated layers. NOTES.md stays under about a page. Feature docs in [docs/](docs/) are updated only when that feature's code changes.
