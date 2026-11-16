// Per-instrument capability and rights matrix (F17.03): what each source can deliver for an asset, what the desk has
// observed, and which desk features are therefore enabled, limited or disabled — with the reason in words. Pure; no IO.
// Not a replay-engine source. Rules and the provider facts behind each row: docs/REFERENCE.md#capabilities.
//
// States: yes · entitlement (delivered when the account is entitled; a refusal is shown) · conditional (depends on the
// route, stated) · not-implemented (the provider offers it, TradeDesk does not use it) · no · synthetic (simulator) ·
// recorded (replay: present only where the recording holds it) · unknown.

export const CAPS = [
  ['trades', 'Individual trades'], ['side', 'Aggressor side'], ['quotes', 'Best bid/ask (level 1)'], ['depth', 'Market by price (level 2)'],
  ['mbo', 'Market by order'], ['orderIds', 'Order ids on trades'], ['sequence', 'Source sequence / gap contract'], ['tradeHistory', 'Trade back-fill'],
  ['barHistory', 'Minute/daily history'], ['greeksOI', 'Option Greeks / open interest'], ['conditions', 'Trade conditions'], ['corrections', 'Trade cancels/corrections'],
  ['realtime', 'Real time or delayed'], ['entitlement', 'Market-data entitlement'], ['session', 'Session hours / open state'],
];
const USABLE = new Set(['yes', 'entitlement', 'conditional', 'synthetic', 'recorded']);

/** Provider facts (sources: docs/LIVE_PROTOCOL.md, archive/process-2026-11/PROVIDER_ADAPTERS.md, docs/SCHWAB_TRADER_API_REFERENCE.md, server/desk/service.mjs). */
const RITHMIC_FUTURE = {
  trades: ['yes', 'Rithmic trade prints (T/TC lines).'],
  side: ['yes', 'Exchange aggressor field; a blank side stays unknown, never guessed.'],
  quotes: ['yes', 'Best bid/offer (BB lines).'],
  depth: ['entitlement', 'Market by price needs the exchange depth entitlement on the Rithmic account; a refused image shows "price book refused (rp N)".'],
  mbo: ['conditional', 'Market by order only when R|Trader Pro is not an aggregator (the bridge reports it) and the account is entitled for it.'],
  orderIds: ['conditional', 'Aggressor/passive exchange order ids arrive with market by order (same conditions).'],
  sequence: ['no', 'No source sequence or gap contract: the desk detects gaps itself (GAP lines, back-fill).'],
  tradeHistory: ['yes', 'Session trade back-fill from the history plant; completeness is not certified by the source.'],
  barHistory: ['yes', 'Minute/daily history with aggressor profile.'],
  greeksOI: ['conditional', 'Open interest from Rithmic statistics. Options on the future come where the Rithmic account carries the CME options entitlement for the product: this account delivers CME option quotes on NQ (best bid/ask observed October 26 to November 2, 2026 through the gamma service\'s options board); Greeks are modelled (Black-76 from the quote), not provider values.'],
  conditions: ['yes', 'Condition trades arrive separately (TC) and can be excluded.'],
  corrections: ['no', 'Not supplied: the bridge emits no trade cancels/corrections (Rithmic support unverified).'],
  realtime: ['yes', 'Real time through R|Trader Pro; the bridge has no delayed mode.'],
  entitlement: ['entitlement', 'Per-exchange entitlements on the Rithmic account; a refused subscription or book is shown per instrument.'],
  session: ['conditional', 'Configured exchange session table (src/core/session.mjs); exchange holidays/early closes are not known.'],
};
const RITHMIC_OPTION = {
  ...RITHMIC_FUTURE,
  depth: ['entitlement', 'Option depth needs the CME options entitlement on the Rithmic account.'],
  greeksOI: ['entitlement', 'Quotes and open interest need the CME options entitlement; Greeks are modelled (Black-76 from the quote), not provider values.'],
};
const SCHWAB_EQUITY = {
  trades: ['no', 'Schwab level 1 carries no individual trades: volume is the cumulative total.'],
  side: ['no', 'No aggressor side in Schwab level 1.'],
  quotes: ['yes', 'Level 1 quotes (LEVELONE_EQUITIES, or 2 s REST polling when the streamer is unavailable).'],
  depth: ['unknown', 'Schwab streams level 2 (the NYSE and Nasdaq books, NYSE_BOOK and NASDAQ_BOOK, added together by the desk — not the whole market) only with level2Permissions; TradeDesk does not subscribe them until userPreference shows that permission (not known yet).'],
  mbo: ['no', 'Schwab offers no market-by-order data.'],
  orderIds: ['no', 'No order ids in level 1.'],
  sequence: ['no', 'No sequence numbers in level 1.'],
  tradeHistory: ['no', 'No trade-by-trade history.'],
  barHistory: ['yes', 'Minute/daily price history and live one-minute bars (CHART_EQUITY).'],
  greeksOI: ['yes', 'Option chains with provider Greeks and open interest (chain refetched at most once a minute; isDelayed shown).'],
  conditions: ['no', 'No trade conditions in level 1.'],
  corrections: ['no', 'Not applicable: no individual trades.'],
  realtime: ['conditional', 'Real time (SIP) when the account is entitled; otherwise NFL quotes — delayed or from a subset of exchanges (quote field "delayed").'],
  entitlement: ['entitlement', 'Streamer LOGIN status (PN/NP/PP) and userPreference offers (level2Permissions, mktDataPermission) decide what is delivered; not known until Schwab connects.'],
  session: ['conditional', 'Schwab market hours (GET /markets, today to one year ahead) when fetched; otherwise the configured US table (04:00 day start, 09:30–16:00 regular; no holidays).'],
};
const SCHWAB_INDEX = {
  ...SCHWAB_EQUITY,
  trades: ['no', 'An index has no trades: Schwab sends its value (level 1) only.'],
  quotes: ['yes', 'Index value (level 1); no bid/ask size.'],
  barHistory: ['yes', 'Minute/daily index history (no volume).'],
  greeksOI: ['yes', 'Index option chains (e.g. SPX) with provider Greeks and open interest.'],
};
/** A future through Schwab: level 1 and one-minute bars (real records, November 3, 2026). Schwab's books are for stocks and options. */
const SCHWAB_FUTURE = {
  ...SCHWAB_EQUITY,
  quotes: ['yes', 'Level 1 quotes (LEVELONE_FUTURES, or 2 s REST polling when the streamer is unavailable).'],
  depth: ['no', 'Schwab offers no book for futures: its book services cover stocks and options.'],
  barHistory: ['yes', 'Minute/daily price history and live one-minute bars (CHART_FUTURES).'],
  greeksOI: ['conditional', 'Open interest from level 1. Options on the future: the gamma panel\'s "Schwab futures options" source; ES and NQ can also project QQQ and SPY.'],
  realtime: ['conditional', 'Real time when the quote says so (quote field "delayed").'],
  entitlement: ['entitlement', 'Schwab decides what the account receives; not known until Schwab connects.'],
  session: ['conditional', 'Configured exchange session table (src/core/session.mjs); exchange holidays/early closes are not known.'],
};
/** A currency pair through Schwab: bid, ask and their midpoint, nothing else (real replies, November 4, 2026). */
const SCHWAB_FOREX = {
  ...SCHWAB_FUTURE,
  trades: ['no', 'Schwab sends no trades for a currency pair: its last price is the midpoint of bid and ask, and its volume is always 0.'],
  quotes: ['yes', 'Bid, ask and their midpoint (LEVELONE_FOREX, or 2 s REST polling when the streamer is unavailable). Schwab says 1,000,000 for every size, so no size is shown.'],
  depth: ['no', 'Schwab offers no book for currency pairs.'],
  barHistory: ['conditional', 'Schwab answers no price history for a currency pair: a chart is built only from the prices the desk has seen.'],
  greeksOI: ['no', 'Schwab has no options or open interest for a currency pair.'],
  session: ['conditional', 'TradeDesk\'s own table: from 17:00 New York, Sunday to Friday, no holidays (src/core/session.mjs).'],
};
const SIM = Object.fromEntries(CAPS.map(([k]) => [k, ['synthetic', 'Simulated offline data: not market behaviour.']]));
SIM.sequence = ['no', 'The simulator has no sequence contract.'];
SIM.entitlement = ['synthetic', 'Simulated offline data: no entitlement applies.'];

const LOGIN_TEXT = { PN: 'Non-Paying Professional', NP: 'Non-Professional', PP: 'Paying Professional' };
/** What a Schwab stock's book is, in one sentence (the DOM footer, the chart badge hover, the capability row say it the same way). */
export const SCHWAB_BOOK_LABEL = 'Schwab NYSE and Nasdaq book services combined: participant quotes, shown at most once a second';
export const SCHWAB_BOOK_VENUES = { Q: 'Nasdaq book', N: 'NYSE book' };
/**
 * The venues' delivery for one symbol from the Schwab facts (observed.books[symbol] = { Q: { state, snapshots, gapMs, levels }, N }):
 * "Nasdaq delivering (8+9 levels, one every 1.0 s) · NYSE stale (15+15 levels, 2,000 snapshots)"; '' when no venue has delivered.
 */
export function schwabBookVenueText(books) {
  if (!books || typeof books !== 'object') return '';
  return Object.entries(books).map(([code, v]) => (SCHWAB_BOOK_VENUES[code] || code) + ' ' + (v.state === 'stale' ? 'stale' : 'delivering') + ' (' + (v.levels ? v.levels[0] + '+' + v.levels[1] + ' levels' : 'no levels')
    + (v.gapMs > 0 ? ', one every ' + (v.gapMs / 1000).toFixed(1) + ' s' : v.snapshots > 0 ? ', ' + v.snapshots + ' snapshot' + (v.snapshots === 1 ? '' : 's') : '') + ')').join(' · ');
}
/**
 * Schwab facts observed by the desk (server/desk/schwab.mjs 'SCAP'): observed.level2 (userPreference offers level2Permissions),
 * observed.login (streamer LOGIN status PN/NP/PP), observed.mktData, observed.book (market book state), observed.books (this
 * symbol's venues: delivery state, snapshot count, interval, levels), observed.hours ({ source, phase, name }) and
 * observed.securityStatus (Normal/Halted/Closed).
 */
function schwabObserved(key, o, asset, set) {
  if (key === 'depth' && asset !== 'index' && asset !== 'future' && asset !== 'forex') {
    const venues = schwabBookVenueText(o.books);
    if (o.level2 === true) set(['conditional', SCHWAB_BOOK_LABEL + ' — not the whole market; throttled aggregated snapshots by price, not event-by-event' + (venues ? ': ' + venues + '.' : o.book === 'ready' ? ' (no venue has delivered on this connection yet).' : '.')]);
    else if (o.level2 === false) set(['no', 'Schwab userPreference offers level2Permissions false: no level 2 (NASDAQ_BOOK / NYSE_BOOK) for this account.']);
  }
  if (key === 'entitlement' && (o.login || o.level2 != null || o.mktData)) {
    const st = o.login?.status, parts = [st ? 'Streamer LOGIN status ' + st + ' (' + LOGIN_TEXT[st] + ')' : o.login ? 'Streamer LOGIN gave no entitlement status: NFL/delayed quotes' : null,
      o.mktData ? 'mktDataPermission ' + o.mktData : null, o.level2 != null ? 'level2Permissions ' + o.level2 : null].filter(Boolean);
    set([st ? 'yes' : 'conditional', parts.join(' · ') + '.']);
  }
  if (key === 'session' && o.hours && asset !== 'future' && asset !== 'forex') { // these are Schwab's hours for stocks
    const h = o.hours, halted = o.securityStatus && o.securityStatus !== 'Normal' ? ' · security status ' + o.securityStatus : '';
    set(h.source === 'schwab' ? ['yes', 'Schwab market hours for ' + h.date + (h.name ? ' (' + h.name + ')' : '') + ': ' + (h.phase === 'closed' ? 'closed' : h.phase + ' session') + halted + '.']
      : ['conditional', 'Configured US table (' + (h.reason || 'Schwab hours not fetched') + ')' + halted + '.']);
  }
}

const DECLARED = new Map();
const DECLARED_STATES = new Set(['yes', 'entitlement', 'conditional', 'not-implemented', 'no', 'synthetic', 'unknown']);
/**
 * The capability rows of a source added through an asset adapter (docs/ADAPTERS.md#register): its own declaration, fed from
 * the source status. Built-in sources keep their tables above; an invalid or partial declaration is refused (returns false)
 * and the source stays "unknown".
 * @param {string} source @param {any} table
 */
export function declareSourceCapabilities(source, table) {
  if (['sim', 'rithmic', 'schwab'].includes(source) || String(source).startsWith('replay-') || !table || typeof table !== 'object') return false;
  if (!CAPS.every(([k]) => Array.isArray(table[k]) && DECLARED_STATES.has(table[k][0]) && typeof table[k][1] === 'string')) return false;
  DECLARED.set(source, Object.fromEntries(CAPS.map(([k]) => [k, [table[k][0], table[k][1]]]))); return true;
}

/** Asset class of a desk instrument: future, option, stock, etf, index, unknown. */
export function assetClass(inst) {
  const t = String(inst?.type || '');
  if (inst?.exchange === 'FX' || /forex/i.test(t)) return 'forex';
  if (inst?.putCall || /option/i.test(t)) return 'option';
  if (/etf/i.test(t)) return 'etf';
  if (/index/i.test(t)) return 'index';
  if (inst?.exchange === 'US' || /stock|equity/i.test(t)) return 'stock';
  if (/future/i.test(t) || inst?.root && inst.root !== inst.symbol) return 'future';
  return 'unknown';
}

/**
 * Capability matrix for a source and instrument. `source` is the market id's source (rithmic, schwab, sim, replay-N with
 * `recordedFrom`), `observed` optional live facts: { aggregated (source status), book, mbo (market summary states),
 * bookRefused, delayed }.
 * @param {string} source @param {any} inst @param {any} [observed] @param {string|null} [recordedFrom]
 * @returns {{ source: string, asset: string, rows: { key: string, label: string, state: string, reason: string }[], get: (k: string) => any }}
 */
export function capabilityMatrix(source, inst, observed = {}, recordedFrom = null) {
  const asset = assetClass(inst), replay = String(source || '').startsWith('replay-'), base = replay ? recordedFrom : source;
  let table;
  if (base === 'sim') table = SIM;
  else if (base === 'rithmic') table = asset === 'option' ? RITHMIC_OPTION : RITHMIC_FUTURE;
  else if (base === 'schwab') table = asset === 'index' ? SCHWAB_INDEX : asset === 'future' ? SCHWAB_FUTURE : asset === 'forex' ? SCHWAB_FOREX : SCHWAB_EQUITY;
  else table = DECLARED.get(base) || null; // an adapter's own declaration, else unknown
  const rows = CAPS.map(([key, label]) => {
    let [state, reason] = table?.[key] || ['unknown', 'Unknown source: no capability is assumed.'];
    if (replay && state !== 'no' && state !== 'not-implemented') {
      if (key === 'realtime') { state = 'recorded'; reason = 'Replay of a recording: data-clock time, not live.'; }
      else if (state !== 'unknown') { state = 'recorded'; reason = 'As recorded: present only where the recording holds it. ' + reason; }
    }
    if (!replay && base === 'rithmic') {
      if ((key === 'mbo' || key === 'orderIds') && observed.aggregated === true) { state = 'no'; reason = 'R|Trader Pro reports it is an aggregator: market by order is not available on this route.'; }
      if (key === 'mbo' && observed.mbo === 'ready') { state = 'yes'; reason = 'Market by order observed on this instrument.'; }
      if (key === 'depth' && observed.bookRefused != null) { state = 'no'; reason = 'Price book refused by the source (rp ' + observed.bookRefused + '): not entitled or not available.'; }
      else if (key === 'depth' && observed.book === 'ready') { state = 'yes'; reason = 'Market by price observed on this instrument.'; }
    }
    if (!replay && base === 'schwab' && key === 'realtime' && typeof observed.delayed === 'boolean') {
      state = observed.delayed ? 'conditional' : 'yes'; reason = asset === 'future' || asset === 'forex' ? (observed.delayed ? 'Schwab marks these quotes delayed.' : 'Schwab marks these quotes real time.') : observed.delayed ? 'Schwab marks these quotes delayed/NFL (not the consolidated feed).' : 'Schwab marks these quotes SIP (consolidated, real time).';
    }
    if (!replay && base === 'schwab') schwabObserved(key, observed, asset, r => { state = r[0]; reason = r[1]; });
    if (inst?.exchange && !['CME', 'CBOT', 'NYMEX', 'COMEX', 'EUREX', 'ICE', 'CFE', 'US', 'FX'].includes(inst.exchange) && state === 'yes') { state = 'conditional'; reason = 'Unknown exchange ' + inst.exchange + ': ' + reason; }
    return { key, label, state, reason };
  });
  const map = new Map(rows.map(r => [r.key, r]));
  return { source: String(source || ''), recordedFrom, asset, rows, get: k => map.get(k) };
}

/** Desk features and the capabilities each needs (all of `need`; `any` = at least one). */
export const FEATURES = {
  candles: { label: 'Candles', any: ['trades', 'barHistory'] },
  tape: { label: 'Time & sales', need: ['trades'] },
  footprint: { label: 'Footprint', need: ['trades', 'side'] },
  delta: { label: 'Delta / cumulative delta', need: ['trades', 'side'] },
  profile: { label: 'Volume profile', need: ['trades'] },
  // The chart's volume pane: bar totals from trades, or from the source's own bars where it sends no trades (Schwab's
  // history and one-minute bars carry volume; buy / sell stay unknown there — volumestudy.mjs minuteVolumeBars; 2026-11-16).
  volume: { label: 'Volume', any: ['trades', 'barHistory'] },
  vwap: { label: 'VWAP', any: ['trades', 'barHistory'] },
  dom: { label: 'DOM', need: ['depth'] },
  heatmap: { label: 'Heatmap', need: ['depth'] },
  mbo: { label: 'Market by order / queue', need: ['mbo'] },
  iceberg: { label: 'Iceberg signal', need: ['mbo', 'orderIds', 'trades'] },
  sweep: { label: 'Sweep signal', need: ['trades', 'side'] },
  absorption: { label: 'Absorption signal', need: ['trades', 'side', 'depth'] },
  gamma: { label: 'Gamma / options', need: ['greeksOI'] },
  replayTrades: { label: 'Recorded trade replay', need: ['trades'] },
  spread: { label: 'Spread', need: ['quotes'] }, // DOM Spread strip (F17.03 DOM reasons)
};
/**
 * Whether a desk feature works for this matrix, with the reason (F17.03): enabled, limited (depends on an entitlement or
 * route, or synthetic/recorded) or disabled — never claiming parity the source does not have.
 */
export function featureState(matrix, feature) {
  const f = FEATURES[feature]; if (!f) return { state: 'unknown', reason: 'Unknown feature ' + feature };
  const rows = (f.need || f.any).map(k => matrix.get(k)), usable = rows.filter(r => USABLE.has(r.state));
  const missing = rows.filter(r => !USABLE.has(r.state));
  if (f.any ? !usable.length : missing.length) {
    const why = (f.any ? rows : missing).map(r => r.label + ': ' + r.reason).join(' ');
    return { state: 'disabled', reason: f.label + ' needs ' + (f.any ? 'one of ' : '') + (f.any ? rows : missing).map(r => r.label.toLowerCase()).join(f.any ? ' or ' : ' and ') + '. ' + why };
  }
  const soft = (f.any ? usable.slice(0, 1) : rows).filter(r => r.state !== 'yes');
  if (soft.length) return { state: 'limited', reason: f.label + ': ' + soft.map(r => r.label + ' — ' + r.reason).join(' ') };
  return { state: 'enabled', reason: f.label + ' available.' };
}
/**
 * The chart's gamma feature with the gamma service's answer (Monday November 2 item 1). The gamma service finds the option
 * chain by ticker whatever the trade source is (any stock chart draws the Schwab chain's levels), so a resolved result
 * (status ok, any source) means the levels are drawn and the feature is enabled even when the trade source's own row says
 * no option data (greeksOI no). A stale or loading result limits it; without a result the matrix decides, and a
 * disabled feature says in plain words that no option source could be found.
 * @param {ReturnType<typeof capabilityMatrix>} matrix @param {{ status?: string, source?: string, label?: string, reason?: string } | null} [gex]
 */
export function gammaFeatureState(matrix, gex = null) {
  const from = gex?.label || gex?.source || 'the option source', why = String(gex?.reason || '').trim().replace(/\.$/, ''); // the service's reason, without its own full stop
  if (gex?.status === 'ok') return { state: 'enabled', reason: 'Gamma / options available: levels from ' + from + '.' };
  if (gex?.status === 'stale') return { state: 'limited', reason: 'Gamma / options: levels from an older capture of ' + from + (why ? ' — ' + why : '') + '.' };
  if (gex?.status === 'loading') return { state: 'limited', reason: gex.reason ? 'Gamma / options: not ready yet — ' + gex.reason : 'Gamma / options: looking for an option source for this market…' };
  // The service answered "unavailable": nothing is drawn, whatever the source's own row says (a Schwab stock whose chain fetch
  // failed, a future waiting for a live price), and the sentence carries the service's reason.
  if (gex?.status === 'unavailable') return { state: 'disabled', reason: why ? 'Gamma / options: not available for this market — ' + why + '.' : 'Gamma / options: no option source could be found for this market.' };
  return featureState(matrix, 'gamma'); // no service answer (not watched): the source's own row, as before
}
/**
 * What the heatmap chart's status line says instead of "Regime: no data (gap)" on a source with no market by price at all:
 * "not fed" (Monday November 2 item 12). Null when the source delivers (or may deliver) depth (yes, entitlement, conditional,
 * synthetic), when its depth is not known yet, and for a replay, whose coverage label ("no depth recorded") already says
 * what the recording holds. The Schwab books are no longer a case here (2026-11-16): the hub treats their one-second
 * snapshots as the book's ordinary updates, not as rebuilds (server/desk/market.mjs IMAGE_BOOK_SOURCES), so the TD Regime
 * forms on them; regimeBookNote says what it is measured from.
 * @param {ReturnType<typeof capabilityMatrix> | null | undefined} matrix
 */
export function regimeUnavailableText(matrix) {
  const d = matrix?.get?.('depth'); if (!d) return null;
  if (matrix.recordedFrom || String(matrix.source || '').startsWith('replay-')) return null;
  if (d.state === 'no') return 'Heatmap: not fed on this source — ' + d.reason;
  return null;
}
/**
 * What the TD Regime is measured from on a book that arrives as one whole snapshot a second (the Schwab NYSE and Nasdaq
 * books, live or recorded): added to the hover over the regime strip, never to the status line. Null on every other book.
 * @param {ReturnType<typeof capabilityMatrix> | null | undefined} matrix
 */
export function regimeBookNote(matrix) {
  const d = matrix?.get?.('depth'); if (!d) return null;
  const stock = matrix.asset !== 'index' && matrix.asset !== 'future' && matrix.asset !== 'forex';
  const live = d.state === 'conditional' && d.reason.startsWith(SCHWAB_BOOK_LABEL), recorded = matrix.recordedFrom === 'schwab' && stock;
  return live || recorded ? REGIME_SNAPSHOT_BOOK_NOTE : null;
}
export const REGIME_SNAPSHOT_BOOK_NOTE = 'Measured from Schwab\'s NYSE and Nasdaq books, which arrive as one snapshot a second (not the whole market): depth is what those two books show near the price, and book speed is the number of price levels that changed from one snapshot to the next.';
/** Compact capability letters for tables: T trades, S side, Q quotes, D depth, M MBO, H history, G Greeks/OI; lower case = conditional. */
export function capabilityCode(matrix) {
  return [['trades', 'T'], ['side', 'S'], ['quotes', 'Q'], ['depth', 'D'], ['mbo', 'M'], ['barHistory', 'H'], ['greeksOI', 'G']].map(([k, c]) => {
    const s = matrix.get(k).state; return s === 'yes' ? c : USABLE.has(s) ? c.toLowerCase() : '·';
  }).join('');
}
