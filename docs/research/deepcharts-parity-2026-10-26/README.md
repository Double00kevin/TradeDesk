# DeepCharts parity research — October 26, 2026

Source-backed inventory of the official DeepChart Pro, DeepDOM and DeepGamma (Desktop and Web) documentation as of
October 26, 2026, and its comparison with TradeDesk on `main` **4439267**. Research only: no code, runtime, data,
configuration or live service was changed, and no desk run was started. The assessment that uses this folder is
[docs/handoff/2026-10-26-deepcharts-parity-assessment.md](../../handoff/2026-10-26-deepcharts-parity-assessment.md).
PROJECT.md stays the single scope document; nothing here adds, removes or relabels a row. Under the product direction
of October 26 ([PROJECT](../../../PROJECT.md#product-vision)) this folder is a reference inventory for TradeDesk's own
platform: the equivalence verdicts are research, parity is not the success metric, and a vendor difference becomes a
requirement only by Kevin's recorded decision.

## Files

| File | Content |
|---|---|
| [deepchart-indicators-1.md](deepchart-indicators-1.md) | DeepChart Pro "Indicators" articles 1–38 (Absolute Levels … Market Profile), one section per article: settings, display, data needs, status, documentation sufficiency |
| [deepchart-indicators-2.md](deepchart-indicators-2.md) | Articles 39–75 (Market Statistics … Zig Zag), including Price Chart Settings and Templates and Workspaces |
| [deepchart-deep-and-platform.md](deepchart-deep-and-platform.md) | The 12 Deep Indicators (Deep Delta … Deep-M IVB); platform workflows (chart window, price settings, replay, database, shortcuts, themes, rollover, EOD data, diagnostics, risk manager, performance analysis); every help-center category index with article titles; DeepChart pricing and data feeds |
| [deepdom.md](deepdom.md) | DeepDOM features page, all 6 help-center categories (39 articles; 35 inventoried in full), the DeepDOM beta changelog, pricing |
| [deepgamma.md](deepgamma.md) | DeepGamma features page; the 14 Desktop and 19 Web study articles with input-data class (ordinary chain vs CBOE classified flow) and calculation class; Web platform overview; Desktop vs Web table; prices |
| [changelog-roadmap.md](changelog-roadmap.md) | Changelog v15 / DeepDOM beta / v15.6 / v16 item by item, roadmap (not released), blog (18 posts, 7 read), homepage claims, integrations, and a classification table (CONFIRMED CURRENT / ROADMAP / UNVERIFIABLE) |
| [tradedesk-evidence.md](tradedesk-evidence.md) | TradeDesk's evidence classes (A–G) and every row's class on main 4439267, from PROJECT and the acceptance status |
| [comparison.md](comparison.md) | §0: one equivalence verdict per vendor study (CE confirmed by documentation / CD comparable but materially different / M missing / U unverifiable) with the methodology reason; §1–§4: workflow presence and the detail of every difference |

## Method and limits

- Every vendor fact was read with the WebFetch tool from `deepcharts.com` pages on October 26, 2026 (about 220 fetches,
  ~200 distinct URLs; no fetch failed). WebFetch returns a condensed rendering by a summarising model, so wording is a
  close paraphrase unless shown in quotation marks; names, menu paths, numbers and option lists are as the pages state
  them. Images, check-mark graphics and client-rendered lists (the `/datafeeds` provider list) did not extract.
- No browser session, no login (`my.deepcharts.com` never opened), no installation, no inspection of any vendor binary.
  The REA tooling present on this PC was not used (see the assessment, "REA").
- Page metadata shows "Published Oct 26, 2026 2:04 PM UTC" on every page: a site render stamp. Article bodies carry
  "Updated Oct 21/22, 2026"; those are the dates that matter.
- The vendor publishes default values for only a minority of settings and no formulas for the proprietary studies.
  Each inventory section records "Documentation sufficiency" so later work knows what cannot be matched by reading.

## Coverage

Examined: features pages (deepchart, deepdom, deepgamma); help-center indexes (DeepChart: General, How To, Deep
Indicators, Indicators, Trading, Common Issues, Connection, DeepGamma; DeepDOM: 6 categories; DeepGamma Web: 4
categories); all 75 Indicators articles; all 12 Deep Indicators; 16 DeepChart platform / how-to / issue articles;
35 DeepDOM articles; 14 DeepGamma Desktop and 19 DeepGamma Web articles plus the Web platform overview; changelog
index and all four entries; roadmap; blog index and 7 posts; homepage; integrations; pricing (deepchart, deepdom,
deepgamma-web); gamma-demo.

Not explored (titles are on record in the inventories): the 8 Connection guides, Trade Copier and Interactive Brokers
setup, 4 Trading articles (OCO, Orders Window, Portfolio, Trading from the Chart on DeepChart; the DeepDOM ones were
listed), 19 Common Issues articles, 11 education blog posts, tool pages referenced only by name (Finder Window,
Advanced Time & Sales, Big Trades Analysis, "Data base type" wiki), image assets, checkout pages, the empty DeepGamma
Web categories, and anything behind login. `/pricing/deepgamma` does not exist (404); `deepcharts.app` is a parked
domain for sale, not a product.

## Maintaining this folder

Re-run the same fetches when the vendor publishes a new changelog entry (the index listed only v15, DeepDOM beta,
v15.6 and v16 on October 26). Add a dated section rather than rewriting; keep PROJECT.md as the only place where a
TradeDesk row's state changes.
