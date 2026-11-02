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

/** Provider facts (sources: docs/LIVE_PROTOCOL.md, docs/PROVIDER_ADAPTERS.md, docs/SCHWAB_TRADER_API_REFERENCE.md, docs/ALPACA_MARKET_DATA_REFERENCE.md, server/desk/service.mjs). */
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
  trades: ['no', 'Schwab level 1 carries no individual trades: volume is the cumulative total. Prints for US stocks come from the Alpaca source.'],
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
/**
 * Alpaca Market Data (server/desk/alpaca.mjs; facts: docs/ALPACA_MARKET_DATA_REFERENCE.md). The US consolidated tape carries
 * no aggressor side: the side is INFERRED by the quote rule and labelled so — never mixed with Rithmic's exchange-stated side.
 * The feed is one setting: iex (Basic plan: IEX only, 30 symbols) or sip (Algo Trader Plus: every US exchange).
 */
export const ALPACA_EQUITY = Object.freeze({
  trades: ['yes', 'Alpaca stock stream trades (every print with price, size, exchange, conditions and trade id; T/TC lines).'],
  side: ['conditional', 'Inferred by the quote rule (trade at or above the ask = buy, at or below the bid = sell, inside the spread = unknown) from the latest quote at or before the trade; the US consolidated tape states no side. Labelled "inferred" everywhere; never mixed with Rithmic\'s exchange-stated side.'],
  quotes: ['yes', 'Best bid/ask (NBBO on sip; IEX\'s own quote on iex) with sizes in round lots (shown as shares).'],
  depth: ['no', 'Alpaca\'s stock stream has no market by price: no DOM, heatmap or absorption signal on this source.'],
  mbo: ['no', 'No market by order on Alpaca: the iceberg signal needs market-by-order data and order ids.'],
  orderIds: ['no', 'No order ids on US stock trades (only a per-exchange trade id for corrections and cancels).'],
  sequence: ['conditional', 'Per-exchange trade ids name each print for corrections and cancels; there is no sequence number or gap contract, so the desk back-fills from the historical trades endpoint after a reconnect.'],
  tradeHistory: ['yes', 'Historical trades (GET /v2/stocks/trades) for the session on every subscription and reconnect; on iex the IEX prints only; recent sip history needs Algo Trader Plus.'],
  barHistory: ['yes', 'Minute/daily bars (GET /v2/stocks/bars) and live minute bars, used as a cross-check of the desk\'s own bars.'],
  greeksOI: ['no', 'Not used: option chains, Greeks and open interest come from Schwab (gamma).'],
  conditions: ['yes', 'SIP trade conditions on every print; prints whose conditions do not update the price are condition trades (TC), prints that update neither price nor volume are counted in the source facts, not on the tape.'],
  corrections: ['yes', 'Trade corrections and cancels/errors (stream c and x messages, automatic with the trades subscription) → TR / TX by trade id.'],
  realtime: ['conditional', 'Real time on the chosen feed: iex (Basic) is the IEX exchange only, about 2.5 % of US volume; sip (Algo Trader Plus) is the consolidated tape.'],
  entitlement: ['entitlement', 'The plan behind the feed setting: Basic (free: iex, 30 streamed symbols, 200 REST requests a minute) or Algo Trader Plus (sip, unlimited symbols). A refused feed (409) or symbol (405) is shown here.'],
  session: ['conditional', 'Configured US table (04:00 day start, 09:30–16:00 regular); Schwab market hours when Schwab is connected.'],
});
/**
 * Alpaca facts observed by the desk (server/desk/alpaca.mjs 'SCAP'): observed.feed, observed.plan { name, coverage, symbolLimit },
 * observed.refused { code, message } for this symbol, observed.symbolLimit, observed.side { maxAgeS }, observed.sideStats for this symbol.
 */
function alpacaObserved(key, o, set) {
  const feed = o.feed, plan = o.plan;
  if (key === 'realtime' && feed && plan) set([plan.delayed ? 'conditional' : feed === 'sip' ? 'yes' : 'conditional', 'Feed ' + feed + ' (' + plan.name + ' plan): ' + plan.coverage + '.']);
  if (key === 'entitlement' && plan) {
    if (o.refused?.code === 405) set(['no', 'Alpaca symbol limit exceeded (405) on the ' + plan.name + ' plan (' + (plan.symbolLimit ?? 'unlimited') + ' symbols): this symbol is not subscribed. Unwatch another Alpaca symbol or move to Algo Trader Plus.']);
    else if (o.refused) set(['no', 'Alpaca refused this symbol (' + o.refused.code + (o.refused.message ? ': ' + o.refused.message : '') + ').']);
    else set(['yes', plan.name + ' plan on feed ' + feed + (plan.symbolLimit ? ' (' + plan.symbolLimit + ' streamed symbols, ' : ' (unlimited symbols, ') + plan.restPerMinute + ' REST requests a minute).']);
  }
  if (key === 'side' && o.sideStats) {
    const s = o.sideStats, known = (s.B || 0) + (s.S || 0), unknown = Object.entries(s).filter(([k]) => k !== 'B' && k !== 'S').reduce((n, [, v]) => n + (v || 0), 0);
    set(['conditional', 'Inferred by the quote rule (at or above the ask = buy, at or below the bid = sell, inside the spread = unknown; quotes older than ' + (o.side?.maxAgeS ?? 30) + ' s do not count): ' + known + ' prints with an inferred side, ' + unknown + ' unknown (inside the spread ' + (s['inside-spread'] || 0) + ', no usable quote ' + (unknown - (s['inside-spread'] || 0)) + ') since the source started. Never mixed with Rithmic\'s exchange-stated side.']);
  }
}
const SIM = Object.fromEntries(CAPS.map(([k]) => [k, ['synthetic', 'Simulated offline data: not market behaviour.']]));
SIM.sequence = ['no', 'The simulator has no sequence contract.'];
SIM.entitlement = ['synthetic', 'Simulated offline data: no entitlement applies.'];

const LOGIN_TEXT = { PN: 'Non-Paying Professional', NP: 'Non-Professional', PP: 'Paying Professional' };
/** What a Schwab stock's book is, in one sentence (the DOM footer, the chart badge hover, the capability row say it the same way). */
export const SCHWAB_BOOK_LABEL = 'Schwab books, NYSE + Nasdaq combined, one snapshot a second, up to 15 levels per exchange observed';
export const SCHWAB_BOOK_VENUES = { Q: 'Nasdaq', N: 'NYSE' };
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
  if (key === 'depth' && asset !== 'index') {
    const venues = schwabBookVenueText(o.books);
    if (o.level2 === true) set(['conditional', SCHWAB_BOOK_LABEL + ' — not the whole market; throttled aggregated snapshots by price, not event-by-event' + (venues ? ': ' + venues + '.' : o.book === 'ready' ? ' (no venue has delivered on this connection yet).' : '.')]);
    else if (o.level2 === false) set(['no', 'Schwab userPreference offers level2Permissions false: no level 2 (NASDAQ_BOOK / NYSE_BOOK) for this account.']);
  }
  if (key === 'entitlement' && (o.login || o.level2 != null || o.mktData)) {
    const st = o.login?.status, parts = [st ? 'Streamer LOGIN status ' + st + ' (' + LOGIN_TEXT[st] + ')' : o.login ? 'Streamer LOGIN gave no entitlement status: NFL/delayed quotes' : null,
      o.mktData ? 'mktDataPermission ' + o.mktData : null, o.level2 != null ? 'level2Permissions ' + o.level2 : null].filter(Boolean);
    set([st ? 'yes' : 'conditional', parts.join(' · ') + '.']);
  }
  if (key === 'session' && o.hours) {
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
  if (['sim', 'rithmic', 'schwab', 'alpaca'].includes(source) || String(source).startsWith('replay-') || !table || typeof table !== 'object') return false;
  if (!CAPS.every(([k]) => Array.isArray(table[k]) && DECLARED_STATES.has(table[k][0]) && typeof table[k][1] === 'string')) return false;
  DECLARED.set(source, Object.fromEntries(CAPS.map(([k]) => [k, [table[k][0], table[k][1]]]))); return true;
}

/** Asset class of a desk instrument: future, option, stock, etf, index, unknown. */
export function assetClass(inst) {
  const t = String(inst?.type || '');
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
  else if (base === 'schwab') table = asset === 'index' ? SCHWAB_INDEX : SCHWAB_EQUITY;
  else if (base === 'alpaca') table = ALPACA_EQUITY;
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
      state = observed.delayed ? 'conditional' : 'yes'; reason = observed.delayed ? 'Schwab marks these quotes delayed/NFL (not the consolidated feed).' : 'Schwab marks these quotes SIP (consolidated, real time).';
    }
    if (!replay && base === 'schwab') schwabObserved(key, observed, asset, r => { state = r[0]; reason = r[1]; });
    if (!replay && base === 'alpaca') alpacaObserved(key, observed, r => { state = r[0]; reason = r[1]; });
    if (inst?.exchange && !['CME', 'CBOT', 'NYMEX', 'COMEX', 'EUREX', 'ICE', 'CFE', 'US'].includes(inst.exchange) && state === 'yes') { state = 'conditional'; reason = 'Unknown exchange ' + inst.exchange + ': ' + reason; }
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
  volume: { label: 'Volume', need: ['trades'] }, // the chart's volume pane and bar volume (Monday Nov 2 item 10)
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
 * chain by ticker whatever the trade source is (an Alpaca stock chart draws the Schwab chain's levels), so a resolved result
 * (status ok, any source) means the levels are drawn and the feature is enabled even when the trade source's own row says
 * no option data (Alpaca: greeksOI no). A stale or loading result limits it; without a result the matrix decides, and a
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
 * What the heatmap chart's status line says instead of "Regime: no data (gap)" on a source whose depth is not a continuous
 * feed (Monday November 2 item 12). The Schwab books arrive as one snapshot a second; the hub samples heat columns from them
 * (the heatmap draws the snapshots), but every snapshot is a new book image, and the TD Regime tracker restarts on an image
 * column (core/regime.mjs applyColumn), so the regime can never form there. A source with no market by price at all is "not
 * fed". Null when the source delivers (or may deliver) continuous depth (yes, entitlement, synthetic), when its depth is not
 * known yet, and for a replay, whose coverage label ("no depth recorded") already says what the recording holds.
 * @param {ReturnType<typeof capabilityMatrix> | null | undefined} matrix
 */
export function regimeUnavailableText(matrix) {
  const d = matrix?.get?.('depth'); if (!d) return null;
  const schwabBooks = 'TD Regime: not available on Schwab books — every one-second snapshot replaces the whole book, and the regime starts over at each replacement; the heatmap still draws the snapshots.';
  if (matrix.recordedFrom === 'schwab' && matrix.asset !== 'index') return schwabBooks; // a Schwab recording holds the same snapshots (QI lines): the same restarts on replay
  if (matrix.recordedFrom || String(matrix.source || '').startsWith('replay-')) return null;
  if (d.state === 'conditional' && d.reason.startsWith(SCHWAB_BOOK_LABEL)) return schwabBooks;
  if (d.state === 'no') return 'Heatmap: not fed on this source — ' + d.reason;
  return null;
}
/** Compact capability letters for tables: T trades, S side, Q quotes, D depth, M MBO, H history, G Greeks/OI; lower case = conditional. */
export function capabilityCode(matrix) {
  return [['trades', 'T'], ['side', 'S'], ['quotes', 'Q'], ['depth', 'D'], ['mbo', 'M'], ['barHistory', 'H'], ['greeksOI', 'G']].map(([k, c]) => {
    const s = matrix.get(k).state; return s === 'yes' ? c : USABLE.has(s) ? c.toLowerCase() : '·';
  }).join('');
}
