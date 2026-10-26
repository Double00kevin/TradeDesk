# DeepCharts reference-platform parity assessment — October 26, 2026

Branch `docs/deepcharts-parity-2026-10-26` (docs only; from main **4439267**, PR #87). Read-only regarding code, runtime,
data, configuration and the live desk: no test, build, desk run, install, restart or scope change. The October 26
endurance run and the other sessions were not touched. The full inventory and comparison are in
[docs/research/deepcharts-parity-2026-10-26/](../research/deepcharts-parity-2026-10-26/README.md); this file is the
assessment Kevin asked for. PROJECT.md remains the only scope document; nothing below adds, drops or relabels a row.

## Recommendation in one paragraph

Do not change the development plan. The research shows TradeDesk already holds every documented DeepChart Pro and
DeepDOM study name and workflow that does not require order execution or a licensed data feed, and 154 of its 220
rows are accepted on the desk against independent numbers. What separates it from the reference platforms today is
(1) live acceptance of the 66 built rows (already Wave 1–3 of the V1 plan), (2) one short list of real functional
residuals found by this comparison (about a dozen controls, all offline-buildable), (3) the DeepGamma market-maker
suite, which needs a CBOE Open-Close licence TradeDesk does not have and which no code can substitute, and (4) a few
product decisions for Kevin (below). Finish V1, then the Schwab rows, then one parity-residuals batch, then the
custom GEX models and embedded AI on top of the existing gamma captures and runtime-tool API.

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

## 2. What TradeDesk provides, and how well it is verified

Evidence classes and counts: [tradedesk-evidence.md](../research/deepcharts-parity-2026-10-26/tradedesk-evidence.md).
Row-by-row parity: [comparison.md](../research/deepcharts-parity-2026-10-26/comparison.md).

| Reference area | Vendor items documented | TradeDesk coverage | Verified on the desk (class A) | Pending (class B/D) |
|---|---|---|---|---|
| Chart construction, bar types, series, navigation, markers | 12 bar types, 7 display types, countdown, sessions, continuous contracts | all built (F06.01–F06.07, F18.02–F18.03) | F06.02, F06.03, F06.05, F06.06; recording values of F06.01/F06.04/F06.07 | live history, roll series, auction chips (market hours) |
| Drawings, inspection, HTF overlays | 13 drawing objects + v15 extras; crosshair window; Overlay Timeframe ×3 | 14 tools, styles, copy/import/export, Inspector, HTF boxes/column/vertical | F07.01–F07.07 | F07.03 roll paste (ESH7 recording) |
| Conventional studies | 31 | 31 | 30 | ADR Target (PARTIAL, label controls) |
| Context, flow and inspection studies | ≈ 35 named | all names present (14 context + 20 flow) | 32 | Confluence (gamma members), Overlay Symbol (history) |
| Deep studies | 12 | 11 as TradeDesk's own definitions (E01–E06, E08–E12); E07 in the appendix | E01–E06, E08–E10 | E11 (needs ≥ 20 sessions of history), E12 desk check |
| Footprint, profiles, TPO, statistics | Deep Print, Deep Profile, Values, Stats, TPO | F09.01–F09.08, E02–E06 | all | — |
| DOM, heatmap, MBO inference | DeepDOM heatmap, 15 DOM indicators, 4 Deep indicators, meters | F11, F12, F13, E14–E20, the 15 DOM catalog names | F11.03, F11.04, F12.01–F12.05, F13.01–F13.06, all 15 DOM names, E14–E20 | F11.01, F11.02, F11.05, F11.06 (live RTH) |
| Tape, bubbles | Advanced T&S, bubbles, Big Trades | F10.01–F10.03, F10.05 | F10.02, F10.03, F10.05 | F10.01 (live) |
| Options | 6 classic + 8 MM-suite desktop studies; 5 Web-only | 6 classic equivalents + classic versions of GEX profile / heatmap / hedging; 11 records in the licensed appendix | F14.13 (as-of history) | F14.01–F14.07, E21–E33: Schwab during market hours; E26 calibration (4 weeks of captures) |
| Replay, Pattern Builder, backtest | tick replay, Pattern Builder + simulation, strategy report | F15.01–F15.06, E12, E13 | F15.01, F15.02, F15.05, E13 | F15.03/F15.04 live MBO and live alert; F15.06 budgets |
| Journal | performance analysis, journal | F16.01–F16.05 | none (Kevin's own CSV) | all five (Kevin) |
| Platform | templates, workspaces, themes, shortcuts, screenshots, diagnostics, runtime tools | F19.01–F19.08, tools, diagnostics, scanner, correlation, prep/review, backup | F19.01, F19.02, F19.03, F19.06, F19.07 + 5 capabilities | F19.04, F19.05, F19.08 (monitors, budgets); watchlist, scanner (live) |
| Execution, brokers, copier, risk manager | large | none | — | excluded by product decision |

"Verified" means the harness re-derived the expected values from the recording files and an independent reviewer
accepted the screenshots; see the acceptance status for the exact check ids. The October 26 endurance run has not been
judged yet; nothing from it is counted. No side-by-side screenshots of the vendor products were available (the help
pages' images did not extract), so visual parity rests on documented workflows, not pictures.

## 3. The most important gaps

**Functional (TradeDesk can build these offline; none is in the current plan by name):**

1. Pattern Builder / backtest exit model: fixed stop, multiple tick targets, trailing stop, break-even, entry
   expiration, multiple entries, half-bar / ticks-from-close entries (vendor simulation). F15.05 was decided as "simple
   settings" on October 17, so extending it is a **scope decision** for Kevin, not a bug.
2. Footprint extras: Volume Cluster, Pull Back marker, Single Print marker on the footprint (TradeDesk has it on TPO),
   per-bar Ratio text, and side-by-side multi-column footprints in one chart.
3. Important Levels: prior **weekly / monthly** H/L/O/C, prior **VWAP**, in-study time filter (pieces exist in Pivot
   Points / PML / session levels).
4. Session Marker per Globex segment (Asia / Europe / US): segment H/L, open/close, imbalance range, shading and
   segment VWAP as one chart study (the Sessions panel already knows the segments).
5. Overlay of a **second instrument with its own bar type / timeframe** (vendor Overlay Chart / Candlestick Bar);
   TradeDesk's overlays follow the chart's bars.
6. Volume pane: seconds-based volume, absorption / peak markers with alert, delta-range background; Zig Zag
   retracement lines; Bar POC auto std-dev filter; Volume Swing NOE / NOR labels and trend bands.
7. Options classic: expiry window ≤ 91 days (TradeDesk's Schwab request stops at 45), rolling-snapshot and peak lines
   on the option profile, premium unit in Option Volume, regime background bands from Option Summary.
8. DOM / heatmap: "largest single order per level" DOM column and a two-tier large-resting-order highlight; custom
   alert sound files and per-rule popup text.
9. Strategy-report presentation (minor): the journal panel already draws equity by trade, P&L by entry hour and
   daily results, and the backtest panel its equity curve; only by-day / by-month / by-year journal breakdowns and a
   time breakdown of backtest hits are absent.

**Usability (relative to the vendor's out-of-the-box experience):** the vendor ships template and workspace packs with
per-symbol presets (NQ 4-tick rows, Big Trades thresholds); TradeDesk has the library machinery (F19.03) but no shipped
pack. One-click option charts: TradeDesk's P1–P7 preset slots match the vendor's seven shortcuts, but need Schwab in
market hours to be accepted. Looks-review residuals (label placement, held-wall shot, confluence hover) are already
tracked in STATUS and are not vendor gaps.

**Licensed (no code path):** the entire DeepGamma market-maker suite and real-time OI estimate (CBOE Open-Close data,
SPX only), Exclude Market Maker on the heatmap, Option Big Flows / Delta / Net Flow classifications. These are the
appendix rows (7 features, 11 E records). The vendor's own blog confirms the inputs are licensed exchange data, so no
chain-based approximation can be labelled equivalent.

**Decided out:** execution, brokers, trade copier, risk manager (analysis only); dxFeed / CQG / IB feeds and the 15-minute
delayed feed (no new data spending); cloud sync and languages (local, English).

**Same name, different study (document, do not "fix"):** Market Statistics (vendor: a threshold-picking frequency
helper), Session Imbalance (vendor: initial-balance levels, which TradeDesk's IB study covers), Overlay Chart (vendor:
second symbol; TradeDesk: HTF of the same symbol), Shift Candle / Stop Spotter / V-Tracker / Wall / Effort / IVB
(vendor models undisclosed; TradeDesk's definitions are its own by the October 21 decision).

## 4. What is reused (nothing is thrown away)

Every vendor capability judged "=" or "≈" maps to an existing TradeDesk row with its checks, definitions and looks.
The residuals in §3 extend existing studies (`lib:tdimportant`, Session Marker, Zig Zag, Volume pane, footprint
renderer, option profile, backtest engine) rather than adding modules; each carries the established pattern:
DEFINITIONS entry, hand-worked test, `ST-*` harness check, look, version bump. The gamma captures (every minute, as-of
store), the option series, the Pattern Builder input model and the runtime-tool API 2 are the base for Kevin's custom
GEX models and embedded AI; nothing in this assessment competes with them.

## 5. The most efficient order to reference-platform equivalence

1. **V1 waves 1–3 as planned** (STATUS): test-system fixes, live RTH acceptance of the 28 Rithmic rows, endurance
   review, restart recovery, Kevin's two physical checks. No new code beyond the fixes.
2. **Schwab group 2** during market hours: F14 / E21–E33 acceptance; start the 4-week capture window for E26.
3. **Parity residuals batch A** (offline, no engine bump, own-study version bump): §3 items 2, 3, 6 and the Zig Zag
   retracements. Replay-checkable on 2026-10-12 / 2026-10-23.
4. **Parity residuals batch B** (offline): §3 items 4, 5, 7, 8, 9.
5. **Kevin's decisions** (batched, §6): backtest exit model (item 1), E07 re-evaluation, capture retention, template
   pack, catalog closeout with the verified titles.
6. **Custom GEX models and embedded AI** on the gamma capture store and tool API, as PROJECT records them (deferred
   ideas, intact).

Items 3–4 are independent of the live checkout and can be developed in a worktree while Wave 2 waits for market hours;
they must not add load during an endurance run and merge one at a time under Gate A.

## 6. What depends on data, licensing or Kevin

| Requirement | Depends on | Who |
|---|---|---|
| DeepGamma MM suite, OI (R.T.), Big Flows, Net Flow, Option Delta, MM Pressure / Sentiment, Dynamic Walls, Exhaustion (E23, E25, E30, E31, E34–E39; F14.06, F14.08–F14.12) | CBOE Open-Close licence (spending); vendor models undisclosed | Kevin (licence); stays in the appendix |
| Exclude Market Maker (F11.02 maker branch) | participant identity in the feed | data; appendix |
| Deep Trades classes ■ / ◆ (E07, F10.04) | the vendor says Rithmic L1 suffices; TradeDesk already reads aggressor and passive order ids per print — **re-check whether the appendix premise still holds** | Kevin decision after a data check (no spending) |
| CME futures-option gamma (Black-76 inputs), SPX option policy | CME options entitlement; Schwab in RTH | Kevin / market hours |
| 28 live-Rithmic rows, 22 Schwab rows, E26 calibration, ESH7 recording, Thanksgiving holiday chip | market hours and calendar | Claude (Wave 2) |
| F08.08 chime, F16 journal with Kevin's CSV, F19.05 / F19.08 monitors, F02 Narrator, backup folder, F03 library decision | physical checks and decisions | Kevin |
| Backtest exit model (stop / targets / trailing / break-even) | scope decision (October 17 chose simple settings) | Kevin |
| Chain-capture retention 30 → 270 days (vendor 9 months) | disk; a setting | Kevin |
| Shipped template / workspace starter pack with per-symbol presets | product decision | Kevin |
| Catalog closeout (scope conflict 3) | approval of the now-verified 14 + 5 mapping | Kevin |
| F18.01 CME holiday rows | cmegroup.com in the browser | Kevin / Claude |

## 7. REA

Reverse Engineer Anything is present on this PC: an `rea` command in the global npm folder and an `rea` MCP server
connected to this session (binary, managed, Electron, browser-page and runtime tools). Under `C:\Program Files\
Volumetrica Trading\Volumetrica Bridge` sits the vendor's shared feed bridge (name only; not opened), which suggests a
DeepChart or DeepDOM install exists or existed here. **REA was not run and is not recommended for any remaining gap:**

- The undocumented behaviours (§3 "same name, different study", every CBOE study, Big Trades Analysis, Trinity) live
  in the vendor's .NET binaries. Decompiling a protected commercial product needs Kevin's explicit authorization and is
  very likely against the vendor's terms; it is also unnecessary, because Kevin decided on October 21 that TradeDesk
  ships its own definitions for these studies.
- DeepGamma Web needs a paid account and shows licensed CBOE-derived outputs; observing it with REA's web-session tools
  would neither be authorized nor transferable without the data.
- Everything else (settings lists, workflows) was obtainable from the help center. The only thing WebFetch could not
  return is article images; the built-in browser can capture those without REA if a layout question ever needs them.

Legally safe observation that would still help: if Kevin holds a DeepChart licence, screenshots of three settings
dialogs (Deep Print, Market Profile, Option Profile) would settle control layout and default values the articles omit.
That is Kevin's choice; Claude would only read the pictures.

## 8. Smallest independently executable next work batch

**Parity residuals A** (one feature branch, offline, replay-checkable, no engine bump, file-disjoint from the Wave 1
harness fixes):

1. `lib:tdimportant`: add prior-week and prior-month H/L/O/C and prior-session VWAP, plus an ETH / RTH / custom time
   filter; DEFINITIONS entry, hand test, `ST-IMPORTANT` extension, look on 2026-10-23.
2. Zig Zag: optional 38.2 / 50 / 61.8 / 75 % retracement lines off the last confirmed swing (never a provisional one);
   hand test, `ST-ZIGZAG` extension.
3. Footprint: Single Print, Volume Cluster and Pull Back markers as chart settings (own definitions, size-filter aware,
   no-side volume kept apart); `FP-*` check and a look.
4. Volume pane: seconds-based mode and peak / absorption markers as rule inputs (alerts through the existing study-alert
   path); hand test, `CH-VOLUME-PANE` extension.

Done when: merged under Gate A (CI success and an independent review on the head commit), checks PASS on both replay
days on the desk, looks reviewed, one STATUS bullet and a handoff. It changes no PROJECT row state; the rows it touches
(Important Levels, Zig Zag, F09.01–F09.03, Volume) stay accepted until their re-check, which the batch runs itself.

## 9. Research coverage and what remains

Read: all 75 Indicators and 12 Deep Indicators articles, 16 DeepChart platform articles and every category index, 35
of 39 DeepDOM articles (the 4 trading guides listed), all 14 Desktop and 19 Web DeepGamma articles plus the Web overview,
all four changelog entries, roadmap, 7 of 18 blog posts, features, pricing, homepage, integrations. Not read: broker
connection guides, trade copier, IB, the DeepChart trading articles, 19 Common Issues articles, 11 education posts,
anything behind login, images. The vendor publishes defaults for a minority of settings and no formulas for proprietary
studies; those limits are recorded per article and cannot be closed by more reading.

Standing rules observed: no desk, provider, credential, install, binary or live-service action; docs only, in a
separate worktree; no merge.
