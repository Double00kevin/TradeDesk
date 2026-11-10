# TradeDesk

Kevin's local, analysis-only trading desk: charts with studies and drawing tools, footprint, DOM, heatmap, market-by-order, tape, TPO, options gamma (GEX), replay and recording, alerts, scanner, backtest and journal. It runs on Rithmic (ES/NQ and other CME futures) and the Schwab Trader API (stocks, ETFs, options chains). Execution stays in thinkorswim.

Rules for AI assistants: [CLAUDE.md](CLAUDE.md) · Current state and next work: [NOTES.md](NOTES.md) · Feature docs: [docs/](docs/)

## Run it (Windows, from `C:\Users\doubl\Projects\TradeDesk`, no admin)

| Action | Command |
|---|---|
| Start / reopen the window | `TradeDesk.cmd` (or double-click it) |
| Stop | `TradeDesk.cmd stop` |
| Is it running? | `TradeDesk.cmd status` |
| Save the R\|Trader Pro login | `TradeDesk.cmd login` |
| Log in to Schwab (needed every 7 days) | `TradeDesk.cmd schwab-login` |
| Desktop shortcut | `TradeDesk.cmd shortcut` |
| Force rebuild | `TradeDesk.cmd rebuild` |
| Back up desk state | `TradeDesk.cmd backup D:\TradeDesk-backups` (the folder must exist) |

For live futures data, keep R|Trader Pro running and logged in with **Allow Plug-ins** on. Without it, the desk opens on the labelled simulator. The desk serves http://127.0.0.1:8740/.

Install an update: `TradeDesk.cmd stop`, then `git pull --ff-only`, then `TradeDesk.cmd`.

## Develop

Node 22.12+. `npm ci`, then `node scripts/ci/local-gate.mjs` runs typecheck, build and every test.
