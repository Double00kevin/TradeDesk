# DRAFT: DeepGamma catalog closeout (PROJECT scope conflict 3). Waiting for Kevin's approval

**DRAFT. Kevin has not approved this. It changes nothing in PROJECT.md.** PROJECT [scope conflict 3](../PROJECT.md#scope-conflicts-retained-for-resolution) keeps the 14 desktop and 19 Web DeepGamma catalog variants as separate targets until each name has been mapped to a record. The [remaining-rows plan](2026-10-22-remaining-rows-plan.md) (section 6) asks Claude to draft that mapping and Kevin to approve it. The variants stay in scope until Kevin approves this draft and Claude records the outcome in PROJECT.

Branch `docs/project-state-oct22`, October 22, 2026. Docs only.

## Sources and limits

- Names come from the repo's own records: PROJECT E21–E39 (the options part of the study register and the licensed-data appendix), the F14 rows, [DASHBOARD_RESEARCH](../DASHBOARD_RESEARCH.md) ("F14/E21-E39 preserve both sets, including Web-only Pressure/Sentiment/Net Flow/Dynamic Walls/Exhaustion targets"; "fourteen desktop and nineteen Web catalog targets") and [OPTIONS](../OPTIONS.md).
- The vendor catalog pages could not be read from this session, because the fetch permission request got no answer: [desktop](https://www.deepcharts.com/helpcenter/deepgamma) and [Web](https://www.deepcharts.com/helpcenter/deepgamma-web/indicators). The repo also never lists the Web catalog's 19 titles one by one. The **desktop** list below is the 14 records E21–E34. **For the Web list, only the 5 Web-only names (E35–E39) are recorded by name.** The other 14 Web entries are assumed to be the Web versions of E21–E34, because 14 + 5 = 19 and DASHBOARD_RESEARCH says E21–E39 preserve both sets. Check each title against the Web page before approving.
- States are copied from PROJECT on this branch. "Appendix" means the licensed-data appendix, which is outside Complete (Kevin, October 17). Mapping a variant to a record does not claim it matches the vendor's study. Every record stays labelled as TradeDesk's own calculation.

## Desktop catalog (14)

| # | Desktop variant | Record | Feature row | State | Note |
|---|---|---|---|---|---|
| 1 | Option Profile | E21 | F14.01 | BUILT | Weights by strike: GEX, OI, volume, γ×OI, γ×V. Schwab during market hours still needed (class C). |
| 2 | Option Levels | E22 | F14.02 | BUILT | Classic Call/Put/Total #1–#3 activity levels. Schwab during market hours (C). |
| 3 | Option Levels Advanced | E23 | F14.02 (advanced branch) | BLOCKED, appendix | Needs classified positioning / open-close data. |
| 4 | Option Envelopes | E24 | F14.02 | BUILT | Spot-repriced gamma curve with all zero roots, regime, major/minor envelopes, filters and r/q carry. Schwab during market hours (C). |
| 5 | Option Envelopes Advanced | E25 | F14.02 (advanced branch) | BLOCKED, appendix | Needs E23 positioning, the E24 repricer and as-of history. |
| 6 | Option Expected Move | E26 | F14.05 | PARTIAL | Daily and 30-minute bands are built. The calibration report from our own captures is in this branch's base (`feat/platform-final`). It says "insufficient sessions" until there are 20 daily pairs, so the result depends on data. |
| 7 | Option GEX Profile | E27 | F14.03 | BUILT | Proxy GEX in $/1 % and other units. Schwab during market hours (C). |
| 8 | Option GEX Heatmap | E28 | F14.03 | BUILT | Classic 5-min × strike GEX tiles. Classified branch is in the appendix. |
| 9 | Option GEX Profile Hedging | E29 | F14.04 | BUILT | Classic hedging profile. Schwab during market hours (C). |
| 10 | Option Big Flows | E30 | F14.06 | BLOCKED, appendix | Needs licensed buy-sell / open-close labels. |
| 11 | Option Delta | E31 | F14.07 (licensed pane) | BLOCKED, appendix | The pane exists, says it needs classified option flow and draws no data. |
| 12 | Option Volume (Call/Put Volume) | E32 | F14.07 | BUILT | Call/Put Volume pane built from chain totals. |
| 13 | Option Summary | E33 | F14.07 | BUILT | Classic oscillator with regime colours. |
| 14 | Option Summary GEX | E34 | F14.07 (classified pane) | BLOCKED, appendix | The classic Summary GEX history pane exists under preset P7. The classified oscillator is in the appendix. |

## Web catalog (19)

| # | Web variant | Record | Feature row | State | Note |
|---|---|---|---|---|---|
| 1–14 | Web versions of desktop rows 1–14 (titles unconfirmed) | E21–E34, same as the desktop rows | as above | as above | Proposed: one record covers the desktop and Web versions of the same name. The Web title of each must be confirmed. A Web title that differs from every desktop name becomes an unmapped variant. |
| 15 | Option Net Flow | E35 | F14.08 | BLOCKED, appendix | Classified call/put Net Flow accumulation. |
| 16 | Option Market Maker Pressure | E36 | F14.09 | BLOCKED, appendix | Flow labelled by market maker, plus two averages. |
| 17 | Option Market Maker Sentiment | E37 | F14.10 | BLOCKED, appendix | Vendor describes it for SPX/CBOE. The repo does not extend it to other markets. |
| 18 | Option Dynamic Walls | E38 | F14.11 | BLOCKED, appendix | Model inputs would need explicit agreement. |
| 19 | Option Exhaustion Detector | E39 | F14.12 | BLOCKED, appendix | Classified side/action markers. |

## Web titles checked against the vendor's DeepGamma Web pricing page (fetched October 22, 2026)

Source: https://www.deepcharts.com/pricing/deepgamma-web. The page lists 16 indicator titles and one feature, "Convert to Futures Prices". The help-center indicator page (which may list all 19) was not read. Mapping by title, proposed:

| Web title (vendor page) | Record | Note |
|---|---|---|
| Gamma Profile - OI | E21 (Option Profile) | |
| Gamma Levels | E22 (Option Levels) | |
| Put & Call Walls | E22 (Option Levels, call/put #1) — **to confirm** | May be a separate study (highest call/put OI strikes). If so, it needs its own record or a note in E22. |
| Gamma Envelopes | E24 (Option Envelopes) | |
| Expected Move | E26 (Option Expected Move) | |
| GEX Profile | E27 | |
| GEX Heatmap | E28 | |
| GEX Hedging Profile | E29 | |
| Big Flows | E30 | BLOCKED (appendix) |
| Option Delta | E31 | BLOCKED (appendix) |
| Options Volume | E32 | |
| Total GEX Summary | E34 (Option Summary GEX) — **to confirm** (could be E33 Option Summary) | |
| Net Flow | E35 | BLOCKED (appendix) |
| Market Maker Pressure | E36 | BLOCKED (appendix) |
| Dynamic Walls | E38 | BLOCKED (appendix) |
| Exhaustion Detector | E39 | BLOCKED (appendix) |
| Convert to Futures Prices (feature) | the ETF/index → futures price projection (docs/OPTIONS.md: futures price = ETF strike × futures last / ETF last; server/desk/gex.mjs, src/core/hedging.mjs) | Built; part of the F14 rows rather than a study of its own. |

Records with no title on this page: E23 Levels Advanced, E25 Envelopes Advanced, E33 Option Summary, E37 Market Maker Sentiment. They may be on the help-center page, which holds the full 19.

## Other named option targets kept in the same clause

| Target | Record | State | Note |
|---|---|---|---|
| Seven option shortcuts: C/P Sigma, C/P L, GAMMA-P, GAMMA-E, OI(RT), GEX-P, GEX-H | Preset slots P1–P7 (F19.04; [OPTIONS](../OPTIONS.md)) | BUILT | Each shortcut toggles only its own part. Checking them with Schwab chain parts on NQ needs Schwab (C). |
| Net GEX | Additional named row | BUILT | Proxy column/panel, split profiles, exposure history. Schwab (C). |
| Implied volatility and Black-76 gamma | Additional named row | PARTIAL | Needs IV units and futures-option values checked live with Schwab (C). The CME options entitlement question is for Kevin (D). |

## Summary

- **Desktop:** 14 of 14 mapped to a record (E21–E34). By state: 8 BUILT, 1 PARTIAL (E26), 5 BLOCKED in the appendix (E23, E25, E30, E31, E34).
- **Web:** 19 of 19 mapped to a record, under the assumption above. 5 are mapped by name (E35–E39, all BLOCKED in the appendix). 14 are mapped by inference to E21–E34, with titles still to be checked.
- **Variants with no record:** none in this draft. However, the 14 Web titles are not confirmed, so any Web title that does not match a desktop name becomes an unmapped variant and needs a new record. The repo cannot settle this without the Web catalog page.

## What Kevin approves

1. One record per catalog name, covering both its desktop and Web versions (E21–E34). Web-only names keep their own records (E35–E39).
2. Appendix records (E23, E25, E30, E31, E34–E39) stay outside Complete. They are mapped, not closed.
3. When approved, Claude replaces scope conflict 3 in PROJECT with "resolved (Kevin, <date>): mapping in this file". The PROJECT counts do not change, because every variant is already a row.

Before approving: check the 19 Web titles on the [Web catalog page](https://www.deepcharts.com/helpcenter/deepgamma-web/indicators). Mark any title that is not in the table so Claude can add a record for it.
