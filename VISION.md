# TradeDesk vision — the end goal

Kevin's one place for day trading: a self-hosted trading terminal, built as modules (panels, popouts, saved layouts). Kevin sees everything on screen, and Claude sees the same data as his wingman. Orders stay in thinkorswim.

Kevin day trades stocks (long-only momentum, Schwab IRA) and ES/NQ futures equally. Neither comes first.

## Principles

- **See it on screen.** Every number the wingman talks about is on Kevin's screen too, so he learns to read it.
- **One module at a time.** Build it, trade with it in real sessions, then build the next.
- **Every module is a widget.** Each build is its own panel Kevin can place, pop out and save into any layout. It works alone, with no other widget open. Kevin arranges layouts, not Claude.
- **Free data first.** Schwab and Rithmic first; free public sources (SEC EDGAR, Nasdaq halts, FRED) too. A paid feed needs Kevin's OK, with the cost stated.
- **Fails safe.** If the desk breaks, thinkorswim still has everything.
- **Kevin's own studies and drawings.** Custom studies and a full drawing toolbox are core, not extras.

## How a session flows

1. **Breadth:** is the market tradable, and how big? (Full size, half size, or stand aside.)
2. **Premarket prep and scanner:** what's moving, and is it worth working?
3. **Work the trade:** one name up close; orders through thinkorswim.
4. **Journal:** review it after the close.

## Three areas (Kevin, 2026-11-11)

**Watch:** what is the market doing? **Research:** why, and what is the story on this name? **Trade:** work it up close.

## Breadth defaults (Kevin, 2026-11-11)

Changeable.

- **Regime, daily:** SPY and QQQ above the 20-day average and yesterday's high = bullish; below the average and yesterday's low = bearish; otherwise, or if they disagree, mixed.
- **Regime, intraday:** above VWAP and the opening range (8:30–8:45 CT) high = bullish; below both = bearish. Bullish daily with bearish intraday is a dip-buy day, not a chase day.
- **Anchors:** ES read: green at 5+ of 7 above VWAP, red at 2 or fewer. NQ read counts QQQ and SMH twice: green at 6+ of 9, red at 3 or fewer.
- **A/D:** green = higher than 15 minutes ago and positive; red = lower and negative. NYSE drives the ES read, Nasdaq the NQ read.
- **Fear:** green = VIX below today's open and lower than 15 minutes ago; red = above and higher. Term structure: VIX against VIX3M.

Otherwise yellow. Outside regular hours, prices are the session close, as are the futures ratios (NQ ÷ QQQ, ES ÷ SPY) everywhere.

**Futures board:** change from prior settlement; strength: day rank plus last 15 minutes. **Sectors and Themes:** ranked by today’s change; lists editable.

**Macro (2026-11-12):** 10-year and 30-year yields, dollar (UUP), oil, gold, bitcoin, junk bonds (HYG). Headwind = 10-year yield and dollar both up today and rising over 15 minutes; tailwind = both down and falling; otherwise mixed. A 15-minute move under 0.02% (yields: half a hundredth) is flat. A new read shows only after holding 30 seconds. "Credit not confirming": HYG down 0.10% or more with QQQ up 0.10% or more. Outside stock hours the yield and dollar rows read the 10-year note and euro futures, flipped; the yield row too after 2:00 PM CT, when its index stops. No read while those futures are not trading.

**Mega-caps (2026-11-13):** the seven biggest stocks against QQQ, each counting once; list editable. Narrow = QQQ up but fewer than half of them up. Outside regular hours their premarket or after-hours move shows beside the close, tagged.

## Layouts

A layout is a saved arrangement of widgets; the first is **Default**; Kevin creates and names others. No built-in "stock desk" or "futures desk".

## Terms

- **Pace RVOL:** today's volume so far ÷ the average volume by the same time of day over recent sessions. 2 = twice the normal pace.
- **ATR used:** today's high − low as a % of the daily ATR (14 days). 100% = the stock has already moved a typical full day.

Defaults; Kevin may change them to match his thinkorswim studies.

## Modules

| Module | What it shows | Status |
|---|---|---|
| Watch panels | Regime, Anchors, Internals, Fear, Futures, Sectors, Themes, Macro, Mega-caps. Kevin’s three checks show green, yellow or red. The panels show; the size call stays Kevin’s | **Built**; in real-session trial |
| Scanner | thinkorswim's stays (Kevin, 2026-11-13): Schwab has only top-10 lists. Kevin's momo scan: price $2–250, % change ≥ 5, pace RVOL ≥ 2, dollar volume ≥ $5M, float under ~100M | **Parked** |
| Stock card | Panel for the linked chart's stock: float, pace RVOL, dollar volume, distance from the high, momo-rule pass marks, catalyst lines ([NOTES.md](NOTES.md)) | **Built** (2026-11-14); in real-session trial |
| Premarket prep | Gappers, premarket volume, key levels, Kevin's plan | Prep panel exists (prior-session levels + plan notes); gappers come from thinkorswim |
| News, filings, calendars | Headlines, SEC filings, halts, economic and earnings calendars | Four panels built (2026-11-14), free sources plus Alpaca live. Sounds only for Kevin's own stocks and before a high-importance release. No released numbers |
| Journal | Trades, P/L, review notes | Built |
| AI wingman | On request, an AI reads the desk and talks it through against Kevin's own rules. Claude through a connector; Grok through the same read-only summary | **Built** (2026-11-15); in real-session trial, see [NOTES.md](NOTES.md). No order tools, ever |

The trade widgets are built; see [NOTES.md](NOTES.md).

## When a module is done

Kevin says so, after real sessions. Claude asks him after about three.

## Out of scope

- Placing, routing or automating orders.
- Pushing Schwab data to third-party platforms. (Kevin's AI reading it is allowed; see [CLAUDE.md](CLAUDE.md).)
- Paid data without Kevin's OK.
- Multiple users or a public deployment.
