# Schwab capabilities — `feat/schwab-capabilities` (October 22, 2026)

Offline-verified only. No Schwab call, login, credential or account action; every check uses synthetic fixtures that follow the documented field tables in [SCHWAB_TRADER_API_REFERENCE](../SCHWAB_TRADER_API_REFERENCE.md). Nothing here is live or desk acceptance. Base: `main` at 688f15d (includes options 8b with Schwab futures options).

## Visible outcome

- **Equity minute bars** now read CHART_EQUITY the way Schwab documents it (1–5 open/high/low/close/volume, 6 sequence, 7 chart time). Before, the desk read the volume from the sequence field and shifted OHLC. The first live frame that can tell the two layouts apart is written once to server.log, so a live run settles which one Schwab actually sends.
- **Option chains** read bid/ask/last/mark from the spec's names (`bidPrice`, `askPrice`, `lastPrice`, `markPrice`); the old names still work.
- **Gamma panel:** expiry choices show Schwab's expiration type and AM/PM settlement (W 2026-10-23 · W PM); a line shows the live near-ATM option subset. ES/NQ use `$SPX`/`$NDX` chains when the capability check passes (levels at index strikes, no ETF ratio, the futures–index basis stated); otherwise the result says why and the SPY/QQQ route is used.
- **Scanner:** a "Movers" button lists Schwab's top 10 for an index/exchange; "Show" drives the link group. The Data column adds RT / DLY per Schwab symbol.
- **Instrument details:** two new capability rows — *Market-data entitlement* (LOGIN status PN/NP/PP, mktDataPermission, level2Permissions) and *Session hours / open state* (Schwab hours for today or the configured table, plus Halted/Closed security status). Depth for Schwab stocks is "throttled aggregated snapshots" when the account has level 2, "no" when it does not.
- **Equity DOM/heatmap** from NASDAQ_BOOK / NYSE_BOOK, only when userPreference says `level2Permissions` true.
- **Previous-close change** (scanner Chg %) from Schwab's previous close (level-1 field 12 and `pricehistory` `needPreviousClose`).

## Changes

| Item | Where | What |
|---|---|---|
| 1 CHART_EQUITY | `server/desk/schwab.mjs` `CHART_EQUITY_LAYOUTS`, `chartEquityBar`, `chartLayoutsMatching`, `SchwabSource.chartBar` | Explicit `docs` (default) and `legacy` layouts; `settings.schwab.chartEquityLayout` selects. Sanity check: prices > 0, high ≥ open/close ≥ low, volume ≥ 0, chart time a whole minute containing the receive time (or ≤ 2 min after). Flat minutes match both and are skipped; the first unambiguous frame (or "neither" after 200) is logged once with `MISMATCH` when it differs from the configured layout. Also in `facts.chartLayout`. Python: `engine/provider_schemas.chart_equity_layouts_matching`. |
| 2 Chain fields | `normaliseChain` (+ Python `schwab_chain`) | `bidPrice ?? bid`, `askPrice ?? ask`, `lastPrice ?? last`, `markPrice ?? mark`; also `expirationType`, `isIndex`; an index chain named `SPX` for `$SPX` is accepted. |
| 3 Expiration chain | `SchwabApi.expirationChain`, `normaliseExpirationChain`, `GexService.expiryList` | `expiration` or `expirationDate`; type W/M/Q/S with label, AM/PM, standard, roots. Fetched with the chain, once per New York date; in `gex-chain` replies (`expirations`) and the gamma panel's expiry labels. |
| 4 Market hours | `SchwabApi.marketHours`, `normaliseMarketHours`, `hoursPhase`, `MarketCalendar`, `SchwabSource.refreshHours` | `markets=equity,option,future`, one request per date, today to +1 year only (past dates and failures → null → configured table; failures retried after 10 min). Phase per product (pre/regular/post/closed) refreshed each minute into `facts.hours`; the session capability row states it. The desk's session math (`src/core/session.mjs`, replay) is unchanged. |
| 5 LEVELONE_EQUITIES | `EQUITY_QUOTE_FIELDS`, `equityFields`, `SchwabSource.level1` | Adds 9 last size, 10/11 high/low → `HI`/`LO`, 12 previous close → `SP` (`previous-close`), 17 open → `OP`, 18 net change, 32 security status, 33 mark; 0 high/low/open not sent. `delayed` per symbol → `facts.delayed`; REST polling uses `!realtime`. |
| 6 Entitlement + codes | `entitlementFacts`, `loginFacts`, `SchwabStream`, `SchwabSource.notice/takenOver`, `src/core/capabilities.mjs` | LOGIN `status=` PN/NP/PP; offers `level2Permissions`/`mktDataPermission`. Code 12 (login or later): REST polling, message "another connection took over … one streamer connection per Schwab login", **no automatic retry**. Code 19: the refused keys (from the request id) in `facts.symbolLimit` and server.log. Code 30: message, polling, normal retry. New `SCAP` line → `sourceStatus.schwab.facts` (1 Hz status); `observedFor` passes them to the matrix. |
| 7 LEVELONE_OPTIONS | `OPTION_FIELDS`, `optionFields`, `SchwabSource.watchOptions`, `liveOptionKeys`, `GexService.liveOptions/applyLive` | SPY/QQQ only by default; nearest expiry (0DTE when listed) × 5 strikes nearest spot × call/put = 10 symbols each; `settings.schwab.optionStream` {enabled, symbols ≤ 4, strikes 1–10, expirations 1–2}. Recentred on each chain fetch. Records newer than the chain update gamma/Greeks/IV/OI/volume of those contracts (levels between polls; result `stamp` changes); volume increments give an unsigned per-minute call/put flow (`result.liveOptions.flow`). IV field 10 is read as percent like the chain's `volatility` (assumption, to confirm live). |
| 8 Index chains | `INDEX_FOR_FUTURE`, `GexService.fromIndex` | ES/MES → `$SPX`, NQ/MNQ → `$NDX`. Check once per New York date: index quote exists and is within 5 % of the future, then the chain has usable contracts. Works → ratio 1, levels at index strikes, basis stated. Fails → cached for the day, reason appended to the ETF result. `settings.schwab.indexChains: false` turns it off. |
| 9 Previous close | `SchwabApi.history`, `SchwabSource.previousClose` | `needPreviousClose=true` on minute and daily history; `previousClose`/`previousCloseDate` → `SP` line (dated). |
| 10 Movers | `SchwabApi.movers`, `normaliseMovers`, service `schwab-movers`, scanner "Movers" | Index/sort/frequency validated against the spec enums; rows cut to 10. |
| 11 Books | `BOOK_SERVICES`, `bookSnapshot`, `SchwabSource.book/subscribeBooks` | Subscribed only when `facts.level2 === true`; each snapshot → `QI` image (price, aggregate size, maker count). The first venue that delivers a symbol is kept. Capability: `conditional`, "throttled aggregated snapshots by price, not event-by-event". |
| 12 Reference doc | `docs/SCHWAB_TRADER_API_REFERENCE.md` | Spec versions (market data OpenAPI 3.0.3, trading 3.0.1); no published REST rate limit (110/min is TradeDesk's cap); one streamer connection per login; no Greeks/IV for futures options; movers top 10; CHART_EQUITY layout note; §13/§14 updated. |

Service (`server/desk/service.mjs`, not the history path): `SCAP` handling, `configure(settings.schwab)` at start, requests `schwab-movers`, `schwab-hours`, `schwab-expirations`. Client: `src/desk/instrument-info.ts` (`observedFor`, `realtimeTag`), scanner and gamma panels, `OptionChainReply` type. Not touched: `market.mjs`, `chart.ts`, replay-engine sources, `PROJECT.md`.

## Checks actually run (Linux container)

- `npm run typecheck`: 0 errors. `npm run build`: built (existing chunk-size warning only).
- `node --test tests/desk-schwab-capabilities.test.mjs`: 11/11 pass. Reverting three changes (legacy layout by default, `c.bid` only, no `needPreviousClose`) fails tests 1, 2 and 9.
- Full `npm test`: 837 tests, 825 pass, 12 fail — exactly the known guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). The Schwab, gamma and reference files were re-run after a last small edit (unsubscribe clears per-symbol facts): 38/38 pass.
- Python (pytest installed in the container): `tests/test_schwab_capabilities.py` 2/2 (fails to import with the change reverted); `test_schwab_auth` 2, `test_schwab_probe` 6, `test_schwab_rest` 9 pass. `test_schwab_oauth` (8 failures) and the collection of `test_schwab_capture` / `test_provider_adapters` fail identically before and after this change (Windows-only `msvcrt` / Credential Manager paths), so the existing Python chain test could not run here.

## Limits

- Live layout, field names, IV units, book JSON shape, LOGIN `status=` text and movers' `change` units are as documented, not observed: the first live session confirms them.
- The live option subset stays subscribed while the desk runs (released when Schwab is turned off or the desk stops), not when the last gamma panel closes. Its flow is in the gamma result; the chart's Call/Put Volume pane still draws chain-sample increments (chart.ts was out of this lane).
- Market hours inform status and the capability row; session boundaries for studies/replay still use the configured table (F18.01 holidays in study resets remain open).
- Index chains depend on the account's index-option entitlement; a refusal falls back to SPY/QQQ for the day.
- Code 12 deliberately stops streamer retries until Schwab is reconnected.

## Desk checklist (Claude, on Kevin's desk)

1. server.log shows which CHART_EQUITY layout the first live frame matched (`[desk] schwab CHART_EQUITY layout check: …`); if `MISMATCH`, set `settings.schwab.chartEquityLayout` and restart.
2. A Schwab ETF chart's minute volume matches Schwab's own one-minute volume for two or three minutes.
3. Instrument details for SPY: entitlement row shows the LOGIN status and level2Permissions; realtime row RT or DLY matches the scanner tag.
4. Session row says "Schwab market hours for <today>" with the right phase (pre/regular/post/closed).
5. Gamma panel on QQQ: expiry options show type and AM/PM; the "Live level 1 (LEVELONE_OPTIONS)" line shows ~10 contracts with a recent time.
6. Gamma on ESZ6: either "levels at $SPX strikes … basis not applied" or a stated "$SPX chain not used: …" with SPY levels.
7. Scanner → Movers ($SPX, Volume): 10 rows; "Show" opens the symbol in the link group.
8. Scanner Chg % for a Schwab symbol equals (last − previous close) / previous close.
9. If level2Permissions is true: SPY DOM shows book snapshots; otherwise DOM stays disabled with the level-2 reason.
10. No code 12/19/30 lines in server.log during a normal session (if code 12 appears, nothing else may stream on Kevin's Schwab login).
