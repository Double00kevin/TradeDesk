# DeepCharts reference-platform parity assessment — October 26, 2026 (revised the same day)

Branch `docs/deepcharts-parity-2026-10-26` (docs only; from main **4439267**, PR #87). Read-only regarding code, runtime,
data, configuration and the live desk: no test, build, desk run, install, restart or scope change; the delivery plan is
unchanged. The inventory and the comparison are in
[docs/research/deepcharts-parity-2026-10-26/](../research/deepcharts-parity-2026-10-26/README.md). PROJECT.md remains the
only scope document; nothing below adds, drops or relabels a row.

**Revision (Kevin, October 26).** The first version judged parity by whether a workflow with the same purpose exists,
and called the remaining gaps small. That was the wrong yardstick for the goal as stated at the time, which was
functional equivalence with the commercial products (superseded later that day; next paragraph). This version judges every vendor study on user-facing behaviour **and** calculation method,
in four classes, and separates what TradeDesk has verified about itself from what has been demonstrated against the
products (nothing, so far).

**How to read this under the product direction of October 26 (later the same day; [DECISIONS](../../DECISIONS.md#oct26-product-direction)).**
Kevin then set the success metric: TradeDesk is his own platform, the DeepCharts products are references and
inspiration, and exact parity is *not* the goal. The inventory, the evidence classes and the four-class verdicts below
remain valid research and are kept unchanged; what changes is their use. "Comparable but materially different" means a
documented difference to weigh, not a defect; "missing" is split into missing *data* (the 13 licensed items) and missing
*software* (the buildable items); "unverifiable" marks where TradeDesk's own definition is the only possible target.
Sections 5 and 8 size what *reproduction* would take and are kept for that question only; neither is a plan. The
[reconciliation report](2026-10-26-product-direction-reconciliation.md) says how this research feeds the Capabilities
outcome, and the [product outcomes](../../PROJECT.md#product-outcomes) say what is being built.

## Recommendation in one paragraph

Keep the delivery plan. Do not authorize a parity-development batch yet. By documentation, 55 of the 120 vendor studies
are equivalent in method (mostly conventional indicators, footprint, profiles, TPO, CVD, DOM volume studies, iceberg and
liquidity scan), 37 are comparable but materially different, 15 are missing (13 of them licensed CBOE data), and 13 cannot
be judged because the vendor publishes no method. None of the 220 TradeDesk rows has been compared with the products
themselves. Before deciding what to build, the cheapest step that changes the picture is an authorized side-by-side
observation on the same live Rithmic feed (if Kevin holds a DeepChart or DeepDOM licence), which would turn the 55
documentation verdicts into demonstrated ones, measure the 37 differences, and capture the defaults the articles omit.
Only after that is it worth deciding which of the 37 to add as vendor-style variants (about 20 are documented well enough
to build) and which to leave as TradeDesk's own definitions.

## 1. What the reference platforms offer today (October 26, 2026)

Sources: official help centers, features, pricing, changelog (v15 Feb 8, DeepDOM beta May 18, v15.6 Jun 24, v16 Aug
13, 2026), roadmap and blog; about 200 pages read. Per-page detail: the research folder.

- **DeepChart Pro** (Windows .NET desktop, $45 / $69 / $125 per month): 75 documented indicators (31 conventional,
  the rest order-flow and context studies), 12 "Deep" studies (Deep Delta, Pattern Builder with auto-backtester, Deep
  Print footprint, Deep Profile, Profile Swing, Profile Values, Deep Stats, Deep Trades, V-Tracker, Deep Wall, Deep-M
  Effort, Deep-M IVB), 12 bar types, TPO, Advanced DOM, tick replay (0.5–400×), local tick/MBO recording with no
  provider backfill, templates and workspaces (v16: vendor-shipped shared template packs), custom themes, and a full
  execution stack (chart/DOM trading, OCO, risk manager, trade copier, IB/CQG/Rithmic/dxFeed).
- **DeepDOM** (beta, $39 per month, Windows): liquidity heatmap (MBP/MBO, one hour of history loaded by default,
  "24-hour backfill" from the vendor's servers, > 1,000 levels), volume bubbles, advanced time and sales, big-order
  highlight, DOM levels (MBP / biggest MBO), regime and near/far liquidity meters, tick replay with backtester and
  journal, 15 DOM indicators and 4 Deep indicators (Delta, Iceberg, Liquidity Scan, Reload).
- **DeepGamma** (v16 inside DeepChart; Web at $49 / $69 per month): 14 desktop studies, 19 on the Web. The classic
  ones (Option Profile, Levels, Envelopes, Expected Move, Volume, Summary) use ordinary chain data (volume × gamma,
  end-of-day OI) for SPX, NDX, QQQ, SPY. The market-maker suite (GEX Profile, GEX Heatmap, Hedging Profile, Levels
  Advanced, Envelopes Advanced, Summary Gex, Big Flows, Option Delta, Net Flow, MM Pressure, MM Sentiment, Dynamic
  Walls, Exhaustion) uses **licensed CBOE participant / open-close data, SPX only, refreshed once a minute**, with 9
  months of history on desktop and 1 month on the Web. Its models are undocumented.
- **Roadmap items are not released**: Deepchart Web beta/stable, C# custom indicators, marketplace, Mac beta, monthly
  billing. `deepcharts.app` is a parked domain. Marketing numbers (0.015 s refresh, 0.25 s DOM, 0.01 s precision)
  have no stated method.
- **Documentation quality matters for everything below:** the vendor states default values for roughly a sixth of the
  settings and no formula for any proprietary study; several articles contradict themselves. What the articles do give
  consistently is the control set and the visible behaviour.

## 2. What TradeDesk has, and what the evidence proves

Row-level evidence: [tradedesk-evidence.md](../research/deepcharts-parity-2026-10-26/tradedesk-evidence.md).

**Internal state on main 4439267.** 220 rows in the Complete scope: **154 accepted on the desk**; **66 not yet accepted
= 56 BUILT, 9 PARTIAL, 1 UNRESOLVED (F03)**. "Accepted" means the harness re-derived the expected values from the
recording files (never from desk code) and an independent reviewer accepted the screenshots; "BUILT" means the code
and offline checks exist and a desk check on a live session, Schwab in market hours, a missing recording or one of
Kevin's physical checks is still owed. The 18 licensed-data rows are outside Complete. The October 26 endurance run has
not been judged and is not counted.

**What that evidence is, and is not.** It establishes that TradeDesk does what TradeDesk's own definitions say
(docs/STUDIES.md, docs/DEFINITIONS.md), with TA-Lib references for the conventional studies and hand-worked examples for
the rest. **Independently demonstrated equivalence with DeepChart Pro, DeepDOM or DeepGamma: 0 of 220 rows.** No
side-by-side run, screenshot or number from the commercial products exists in the repository, and this research produced
none (no product UI was observed; the help-page images did not extract). Every equivalence verdict below is by
documentation.

**Equivalence by documentation, per vendor study** (full table: [comparison.md §0](../research/deepcharts-parity-2026-10-26/comparison.md)):

| Product | CE confirmed equivalent (by documentation) | CD comparable, materially different | M missing | U unverifiable | Total |
|---|---|---|---|---|---|
| DeepChart Pro conventional | 27 | 2 (Regression Channel, Zig Zag) | 0 | 2 (Inverse Cyber Cycle, ADR Target) | 31 |
| DeepChart Pro context / flow / inspection | 14 | 22 | 1 (Candlestick Bar) | 2 (Ratio Highlight, Shift Candle) | 39 |
| DeepChart Pro Deep Indicators | 3 (Profile, Profile Values, Stats) | 3 (Pattern Builder, Deep Print, Profile Swing) | 1 (Deep Trades) | 5 (Deep Delta semantics, V-Tracker, Wall, Effort, IVB) | 12 |
| DeepDOM | 9 | 8 | 0 | 2 (Stop Run, Deep Delta) | 19 |
| DeepGamma Desktop + Web | 2 (Option Profile, Option Volume) | 2 (Option Levels, Option Summary) | 13 (licensed) | 2 (Envelopes, Expected Move) | 19 |
| **All (120)** | **55** | **37** | **15** | **13** | **120** |

Where the CE verdicts stand: public formulas on both sides and the same parameter set; TradeDesk's outputs verified
against TA-Lib or hand examples. With the same data and settings the numbers are expected to agree. "Expected" is the
operative word until a side-by-side run exists.

**Platform workflows** (not studies; comparison §1, §3): bar types, display types, drawings, crosshair / inspection,
HTF overlays, replay, templates / workspaces / themes / shortcuts / screenshots, diagnostics, DOM analysis columns,
heatmap, bubbles, time and sales, backtester / journal — all present, with the missing controls listed in §3 below.
Execution, brokers, trade copier and risk manager are excluded by product decision.

## 3. The gaps, by class

**CD — comparable but materially different (37).** These are the rows the first version understated. Grouped by what
would be needed to reach the vendor's behaviour:

- *Vendor method documented well enough to add as a variant beside TradeDesk's own definition (≈ 20):* Divergence
  Detector (raw-volume mode; evaluation at tick / N s before close / close), Dynamic POC (rolling N-minute / N-bar window
  with % envelopes), Imbalance Tracker (minimum volume **difference** threshold), Stop Spotter (the vendor's bar-pattern
  filter with its published defaults), Volume/Delta Sprint (rolling sum histogram), Speed of Tape (fixed N-second
  intervals as candles) and Instant (rolling N seconds), FVG (size bounds, % breakout, daily reset, extension), Gap
  Detector (% mode, whole-bar trigger), Important Levels (weekly / monthly, VWAP, time filter), Session Marker (per
  session H/L, open/close, imbalance range, shading, VWAP), Overlay Timeframe Highlight (summaries, range targets),
  Volume (seconds mode, markers, backgrounds), Volume Swing (NOE / NOR, trend bands), Bar POC (auto filter, duration),
  Option Summary (raw net mode with regime bands), Option Levels (extension modes, strength marks; ranking rule still
  unstated), POC Dynamic and Session Imbalance on the DOM, Zig Zag (Highest-Lowest mode, retracements), Regression
  Channel (Zig Zag mode), Pattern Builder simulation (stop / targets / trailing / break-even / expiration / entries —
  a scope decision, since F15.05 was fixed to simple settings on October 17).
- *Vendor method only partly documented; TradeDesk's definition differs and the difference cannot be closed from
  documents (≈ 10):* Confluence Identifier (sources and grading), Auction Gap Tracker (concept), Imbalance Rejector
  (model), Big Trades auto threshold ("Big Trades Analysis"), Absorption, Book Speed (levels consumed vs update rate),
  Deep Reload, Cumulative Iceberg/Stop (depends on each side's detectors), Deep Profile Swing (swing types), Market
  Statistics (different study under the same name), Annotations Overlay (cross-chart import).
- *Deep Print extras (CD):* Volume Cluster, Pull Back, Single Print marker on the footprint, Ratio text, multi-column.

**M — missing (15 + platform controls).** Licensed (13): the DeepGamma market-maker suite and the five Web-only models
(CBOE Open-Close participant data, SPX only; no spending approved; also undocumented models). Buildable (2):
Candlestick Bar / second-instrument Overlay Chart with its own bar type; Deep Trades classes ■ / ◆ — the vendor states
Rithmic L1 suffices and TradeDesk's hub already carries aggressor and passive order ids per print, so the appendix
premise (needs linkage TradeDesk cannot get) deserves a data check before it stays a licence item. Platform controls:
DOM "largest single order per level" mode and two-tier big-order highlight; custom alert sound files and per-rule
popup text; shipped template / workspace starter pack with per-symbol presets; server-side depth backfill (data, not
code); multi-language UI; pencil / lock / hide-all drawing conveniences.

**U — unverifiable (13).** Inverse Cyber Cycle, ADR Target, Ratio Highlight, Shift Candle, Deep Delta range semantics,
Deep V-Tracker, Deep Wall, Deep-M Effort, Deep-M IVB, DeepDOM Stop Run, Option Envelopes, Expected Move, plus the
undocumented parts of otherwise CE studies (Deep Stats ratios / effort, Profile Values nodes, Swing Point filter). For
these TradeDesk's own definitions (Kevin, October 21) are the deliverable; equivalence with the vendor can only ever be
judged by observing the product.

**Usability relative to the vendor's out-of-the-box experience.** The vendor ships template and workspace packs with
per-symbol presets (NQ 4-tick rows, Big Trades thresholds); TradeDesk has the library machinery (F19.03) but no shipped
pack. The seven option shortcuts match (P1–P7) but wait for Schwab in market hours. Looks-review residuals (label
placement, the held-wall shot, the confluence hover) are tracked in STATUS and are not vendor gaps. A true usability
comparison needs the products on screen, which this research could not do.

**Same name, different study (document, do not "fix"):** Market Statistics, Session Imbalance (vendor = initial
balance, covered by TradeDesk's IB study), Overlay Chart (vendor = second symbol; TradeDesk = HTF of the same symbol),
Auction Gap Tracker (vendor = zero-volume runs; TradeDesk = session gap fill), Volume/Delta Sprint (vendor = rolling
sum; TradeDesk = burst detector).

## 4. What is reused

Every CE and CD study maps to an existing TradeDesk row with its checks, definitions and looks; the CD variants would
extend those studies (`tdimportant`, `tddiv`, `dpoc`, `tdimbtrack`, `tdstops`, `tdsprint`, `tdspeed`, `tdfvg`,
`tdgap`, `sessmark`, F07.06, the Volume pane, the footprint renderer, the backtest engine, the option profile) with the
established pattern (DEFINITIONS entry, hand test, `ST-*` check, look, version bump) rather than new modules. The gamma
capture store, option series, Pattern Builder input model and runtime-tool API 2 remain the base for Kevin's custom GEX
models and embedded AI; nothing here competes with them, and nothing is thrown away.

## 5. What it would take to reproduce the full reference-platform functionality (realistic)

| Block | What | Can code do it? | Size, in this project's units |
|---|---|---|---|
| A. Finish the 66 rows | live Rithmic, Schwab, recordings, Kevin's checks | no new code (V1 waves 1–3, Schwab group 2) | the current plan |
| B. Demonstrate the 55 CE verdicts | side-by-side on the same feed (§6); fix whatever disagrees | observation first; fixes small | one observation session plus a fix batch |
| C. Add the ≈ 20 documented CD variants | listed in §3 | yes, offline, replay-checkable | 3–4 batches of the size of a wave step (each one PR with definitions, tests, looks); the Pattern Builder bracket simulation is one batch by itself and needs Kevin's scope decision |
| D. The ≈ 10 partly documented CD items and the 13 U studies | only observation can define a target | no: the vendor's methods are not published | not reproducible as equivalence; similarity judged by observation; TradeDesk's definitions stay |
| E. Buildable M items | Candlestick Bar / second-symbol overlay; Deep Trades classes (after a data check); DOM biggest-order mode and two-tier highlight; alert sounds; starter template pack | yes | about 2 batches |
| F. Licensed M items (13) | DeepGamma MM suite, Web models, Exclude Market Maker | no code path | a licence decision; outside Complete |
| G. Excluded | execution, brokers, copier, risk manager, extra feeds, cloud sync, languages | by decision | — |

So "full reference-platform functionality" splits into: reproducible by building (C + E, about 6 batches after V1),
reproducible only by demonstration and adjustment (B), not reproducible as equivalence (D: proprietary models — the
honest ceiling is "similar, TradeDesk-defined"), and not available without a licence (F). The first version's "a dozen
small residuals" was C + E counted by control, not by study; the count by study above is the realistic one.

## 6. Authorized observation and REA, reconsidered

**What would actually close documentation gaps, and is permitted:**

1. **Side-by-side on the same live feed (highest value).** DeepChart and DeepDOM run in R|Trader Pro plug-in mode
   through the Volumetrica Bridge; TradeDesk is a plug-in on the same R|Trader Pro. If Kevin holds a licence (the
   `C:\Program Files\Volumetrica Trading\Volumetrica Bridge` folder suggests one exists or existed; it was not opened),
   both can show the same instrument at the same minute. Screenshots of both, taken by Kevin or by Claude on Kevin's
   desk with his authorization, would: demonstrate the CE numbers (footprint cells, bar statistics, COT, CVD, profiles
   POC / VA, TPO, VWAP, IB, imbalance counts, Deep Delta ranges, big trades, DOM profiles, iceberg detections);
   quantify the CD differences; and record the vendor's **default values** for every settings dialog, which the articles
   omit for most studies. This is ordinary use of licensed software and reading one's own screen, not reverse
   engineering. Kevin should confirm the licence terms allow screenshots for private comparison (they normally do).
2. **DeepGamma Web free replay demo and the classic studies.** The vendor offers a replay-only demo. Kevin registering
   and viewing SPY / QQQ classic studies (Gamma Profile, Put & Call Walls, Expected Move) on a date for which TradeDesk
   holds its own captures would show the shapes and the control sets; the numbers will differ because the options data
   source differs, so this settles behaviour and defaults, not values. The MM-suite studies stay out of reach without
   the licence and would teach nothing transferable.
3. **Public demonstrations.** The vendor's YouTube bootcamp and help videos are public; watching them is free of any
   restriction and may show behaviours the articles do not (e.g. how Confluence grades zones, what "Half Bar" entry
   means). Not done in this session.

**Where REA fits, and where it does not.** REA is installed (global `rea` command and the connected `rea` MCP server:
binary, managed, Electron, browser-page, native-UI and runtime tools). Its *native-UI observation* tools (screenshot
and accessibility-tree capture of a running application's windows) could make item 1 faster: enumerating every settings
dialog's fields and defaults from the UI tree of a licensed, running DeepChart without touching its code. That is
automation of the user interface, not decompilation, but it is the kind of thing some licence terms still restrict, so
it is Kevin's call after reading them; manual screenshots achieve the same result more slowly. REA's binary and managed
decompilation tools are **not** recommended: they would inspect protected commercial code, and the undocumented models
they could reveal (V-Tracker, Wall, Effort, IVB, Trinity, Big Trades Analysis, the CBOE models) are exactly the ones
Kevin decided to replace with TradeDesk's own definitions. For the Web product, REA's browser-session tools would observe
licensed CBOE-derived outputs behind a paid login; not recommended either.

## 7. Dependencies on data, licensing or Kevin

| Requirement | Depends on | Who |
|---|---|---|
| DeepGamma MM suite, OI (R.T.), Big Flows, Net Flow, Option Delta, MM Pressure / Sentiment, Dynamic Walls, Exhaustion (E23, E25, E30, E31, E34–E39; F14.06, F14.08–F14.12) | CBOE Open-Close licence (spending); vendor models undisclosed | Kevin (licence); stays in the appendix |
| Exclude Market Maker (F11.02 maker branch) | participant identity in the feed | data; appendix |
| Deep Trades classes ■ / ◆ (E07, F10.04) | the vendor says Rithmic L1 suffices; TradeDesk already reads aggressor and passive order ids per print — re-check whether the appendix premise still holds | Kevin decision after a data check (no spending) |
| Side-by-side demonstration (§6 item 1) and settings-default capture | a DeepChart / DeepDOM licence and its terms | Kevin |
| DeepGamma Web demo observation (§6 item 2) | registering for the free replay demo | Kevin |
| CME futures-option gamma (Black-76 inputs), SPX option policy | CME options entitlement; Schwab in RTH | Kevin / market hours |
| 28 live-Rithmic rows, 22 Schwab rows, E26 calibration, ESH7 recording, Thanksgiving holiday chip | market hours and calendar | Claude (Wave 2) |
| F08.08 chime, F16 journal with Kevin's CSV, F19.05 / F19.08 monitors, F02 Narrator, backup folder, F03 library decision | physical checks and decisions | Kevin |
| Backtest bracket simulation (stop / targets / trailing / break-even) | scope decision (October 17 chose simple settings) | Kevin |
| Chain-capture retention 30 → 270 days (vendor 9 months) | disk; a setting | Kevin |
| Shipped template / workspace starter pack | product decision | Kevin |
| Catalog closeout (scope conflict 3): the vendor's desktop (14) and Web (19) titles confirm the October 22 draft's 14 + 5 mapping; "Put & Call Walls" = Option Levels (Call/Put Σ), "Total GEX Summary" = Option Summary Gex, "Gamma Levels" = Option Levels Advanced | approval | Kevin |
| F18.01 CME holiday rows | cmegroup.com in the browser | Kevin / Claude |

## 8. Next work batch — not authorized; recorded for when Kevin decides

Kevin's answer to the first version was "not yet". The smallest independently executable batch, should he authorize
one after the observation step, is unchanged in shape and listed here so it is not lost: **parity residuals A**
(offline, replay-checkable, no engine bump): Important Levels weekly / monthly + prior VWAP + time filter; Zig Zag
Highest-Lowest mode and retracement lines; footprint Single Print / Volume Cluster / Pull Back markers; Volume pane
seconds mode and peak / absorption markers as rule inputs. A better-informed first batch would be chosen after §6 item 1,
because the observation decides which CD differences matter in use. Under the October 26 product direction the choice is
made by analytical benefit, not by parity: any of these items becomes work only as a PROJECT row Kevin approves, and the
observation step is optional (it needs a licence Kevin has not said he holds).

## 9. Research coverage and what remains

Read: all 75 Indicators and 12 Deep Indicators articles, 16 DeepChart platform articles and every category index, 35
of 39 DeepDOM articles (the 4 trading guides listed), all 14 Desktop and 19 Web DeepGamma articles plus the Web overview,
all four changelog entries, roadmap, 7 of 18 blog posts, features, pricing, homepage, integrations. Not read: broker
connection guides, trade copier, IB, the DeepChart trading articles, 19 Common Issues articles, 11 education posts,
videos, anything behind login, images. The vendor publishes defaults for a minority of settings and no formulas for
proprietary studies; those limits are recorded per article and cannot be closed by more reading — only by §6.

Standing rules observed: no desk, provider, credential, install, binary or live-service action; docs only, in a
separate worktree; no merge.
