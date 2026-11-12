# TradeDesk vision — the end goal

Kevin's one place for day trading: a self-hosted trading terminal, built as modules inside TradeDesk's workspace (panels, popouts, saved layouts). Kevin sees everything on screen, and Claude sees the same data as his wingman. Orders stay in thinkorswim.

Kevin day trades stocks (long-only momentum, Schwab IRA) and ES/NQ futures equally. Neither comes first: the terminal serves both.

## Principles

- **See it on screen.** Every number the wingman talks about is visible to Kevin too, so he learns to read it himself.
- **One module at a time.** Build it, trade with it in real sessions, then build the next.
- **Every module is a widget.** Each build is its own panel that Kevin can place, pop out and save into any layout. A widget works alone: it never needs another widget to be open. Layouts are arranged by Kevin, not built by Claude.
- **Free data first.** Schwab Trader API and Rithmic first; free public sources (SEC EDGAR, Nasdaq halts, FRED) are allowed too. A paid feed needs Kevin's OK, with the cost stated.
- **Fails safe.** If the desk breaks, thinkorswim still has everything. Trading never depends on TradeDesk.
- **Kevin's own studies and drawings.** Custom studies and a full drawing toolbox are core, not extras.

## How a session flows

1. **Breadth:** is the market tradable, and how big? (Full size, half size, or stand aside.)
2. **Premarket prep and scanner:** what's moving, and is it worth working?
3. **Work the trade:** one name up close. Orders go through thinkorswim.
4. **Journal:** review it after the close.

## Three areas (Kevin, 2026-11-11)

**Watch:** what is the market doing? **Research:** why, and what is the story on this name? **Trade:** work it up close.

## Breadth defaults (Kevin, 2026-11-11)

Starting values, changeable in settings.

- **Regime, daily:** SPY and QQQ above the 20-day average and yesterday's high = bullish; below the average and yesterday's low = bearish; otherwise, or if they disagree, mixed.
- **Regime, intraday:** above VWAP and the opening range (8:30–8:45 CT) high = bullish; below both = bearish. Bullish daily with bearish intraday is a dip-buy day, not a chase day.
- **Anchors:** ES read: green at 5+ of 7 above VWAP, red at 2 or fewer. NQ read counts QQQ and SMH twice: green at 6+ of 9, red at 3 or fewer.
- **A/D:** green = higher than 15 minutes ago and positive; red = lower and negative. NYSE drives the ES read, Nasdaq the NQ read.
- **Fear:** green = VIX below today's open and lower than 15 minutes ago; red = above and higher. Term structure: VIX against VIX3M.

Otherwise yellow. Outside regular hours, prices are the session close, as are the futures ratios (NQ ÷ QQQ, ES ÷ SPY) everywhere.

**Futures board:** change from prior settlement; strength: day rank plus last 15 minutes. **Sectors and Themes:** ranked by today’s change; lists editable.

**Macro (2026-11-12):** 10-year and 30-year yields, dollar (UUP), oil, gold, bitcoin, junk bonds (HYG). Headwind = 10-year yield and dollar both up today and rising over 15 minutes; tailwind = both down and falling; otherwise mixed. "Credit not confirming" when HYG is down 0.10% or more with QQQ up 0.10% or more. Outside stock hours the yield and dollar rows read the 10-year note and euro futures, flipped and labelled (a deliberate exception).

## Layouts

A layout is a saved arrangement of widgets. The first is **Default**; Kevin creates and names others. There is no built-in "stock desk" or "futures desk".

## Terms

- **Pace RVOL:** today's volume so far ÷ the average volume by the same time of day over recent sessions. 2 = twice the normal pace.
- **ATR used:** today's high − low as a % of the daily ATR (14 days). 100% = the stock has already moved a typical full day.

These are the default definitions; Kevin may change them to match his thinkorswim studies.

## Modules

| Module | What it shows | Status |
|---|---|---|
| Watch panels | Regime, Anchors, Internals, Fear, Futures, Sectors, Themes. Kevin’s three checks show green, yellow or red. The panels show; the size call stays Kevin’s | **Built**; in real-session trial. Macro planned; mega-caps to build |
| Scanner and watchlist | One scan engine (keeps a list of stocks fresh, filters and sorts it); each scan is a saved set of filters on it. Momo scan: price $2–250, % change ≥ 5, pace RVOL ≥ 2, dollar volume ≥ $5M, float under ~100M; columns like gap %, premarket volume, % from HOD, VWAP distance, ATR used | **To build from scratch.** Whole-market scan and float may need a paid source |
| Premarket prep | Gappers, premarket volume, key levels, Kevin's plan | Prep panel exists (prior-session levels + plan notes); gappers **to build** as a scan on the scanner engine |
| News, filings, calendars | Headlines, SEC filings, halts, economic and earnings calendars | **To build.** SEC EDGAR, Nasdaq halts and FRED are free; real-time headlines may cost money |
| Journal | Trades, P/L, review notes | Built |
| AI wingman | Claude reads the desk's live data (breadth, scanner hits, levels, the chart Kevin is on) and talks it through | **To build.** Read-only connection from Claude Desktop / Claude Code to the desk; no order tools, ever |

The trade widgets (charts, studies, drawings, book, tape, footprint and the rest) are built; see "Built" in [NOTES.md](NOTES.md).

## When a module is done

Kevin says so, after using it in real sessions. Claude asks him after about three sessions.

## Out of scope

- Placing, routing or automating orders.
- Pushing Schwab data to third-party platforms. (Claude reading it for Kevin's personal use is allowed; see the hard rule in [CLAUDE.md](CLAUDE.md).)
- Paid data without Kevin's OK.
- Multiple users or a public deployment.
