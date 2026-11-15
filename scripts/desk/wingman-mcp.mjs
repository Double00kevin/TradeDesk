#!/usr/bin/env node
// TradeDesk wingman connector: a small MCP server (Model Context Protocol, over this program's own standard input and
// output) that lets Claude read the desk's read-only summary, GET /api/desk/snapshot on 127.0.0.1 (docs/SNAPSHOT_API.md).
//
// What it can do: read. Every tool is one GET of the desk's summary on this PC. It opens no port and no listener, makes
// no request to any other machine, writes no file, and holds no login, key or token. It cannot place, change or cancel
// anything: the summary it reads has no such address. The desk itself stays closed to the network.
//
// Add it to Claude Code (one line, in a terminal):
//   claude mcp add tradedesk -- node C:\Users\doubl\Projects\TradeDesk\scripts\desk\wingman-mcp.mjs
// Add it to Claude Desktop: Settings, Developer, Edit Config, and inside "mcpServers" put
//   "tradedesk": { "command": "node", "args": ["C:\\Users\\doubl\\Projects\\TradeDesk\\scripts\\desk\\wingman-mcp.mjs"] }
// then restart Claude Desktop. The desk must be running for the tools to answer.
//
// No package is needed: the protocol is one JSON message per line (JSON-RPC 2.0).

import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { READING_RULES, ctText } from '../../src/core/wingman.mjs';

export const SERVER = { name: 'tradedesk-wingman', version: '1.0.0' };
export const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const PORT = /^[0-9]{2,5}$/.test(process.env.TRADEDESK_PORT || '') ? process.env.TRADEDESK_PORT : '8740';
/** The only place this program ever reads: the desk's summary on this PC. */
export const SUMMARY = 'http://127.0.0.1:' + PORT + '/api/desk/snapshot';
const SYMBOL = /^[A-Z][A-Z0-9.\/\-]{0,9}$/, MARKET = /^[a-z][a-z0-9-]{1,31}\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._\/-]{1,40}$/, PRICE = /^\d{1,6}(\.\d{1,4})?$/;

export const INSTRUCTIONS = [
  'These tools read Kevin\'s TradeDesk, his own trading analysis desk on this PC. They only read. Rules for every answer built on them:',
  ...READING_RULES.map((r, i) => (i + 1) + '. ' + r),
  'Start with desk_rules when a question touches Kevin\'s rules. Use desk_markets to see which markets are live before desk_market. Rithmic futures markets are served only as the summary desk_market gives; nothing rawer is available here.',
].join('\n');

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const none = { type: 'object', properties: {}, additionalProperties: false };
const tool = (name, title, description, inputSchema = none) => ({ name, title, description: description + ' Read-only. Every section has a state (ok, partial, stale, warming, unavailable), a data time in Central time (dataTimeCT) and the desk\'s own warnings: report them.', inputSchema, annotations: { title, ...readOnly } });
export const TOOLS = [
  tool('desk_rules', 'Kevin\'s rules', 'Kevin\'s trading rules file as he last saved it, with its last-changed date, and the rules for reading the desk. Read this before judging anything against his rules.'),
  tool('desk_markets', 'Live markets', 'Which sources are connected and which markets the desk is following right now (ids for desk_market).'),
  tool('desk_market', 'One market', 'One live market: price, session, 1-minute and 5-minute bars, the current footprint bar, order-flow signals, the order book and gamma levels.', { type: 'object', properties: { market: { type: 'string', description: 'A market id from desk_markets, for example rithmic|CME:MNQZ6 or schwab|US:NVDA' } }, required: ['market'], additionalProperties: false }),
  tool('desk_watch_panels', 'Watch panels', 'The nine watch panels with their reads: Regime (daily and intraday), Anchors, Internals, Fear, Futures, Sectors, Themes, Macro and Mega-caps.'),
  tool('desk_stock_card', 'Stock card', 'The Stock card: price, change, float, volume and pace, highs, and the five momentum checks. With no symbol: the cards open on the desk. With a symbol: that stock (the desk reads it for three minutes).', { type: 'object', properties: { symbol: { type: 'string', description: 'A US stock ticker in capitals, for example NVDA' } }, additionalProperties: false }),
  tool('desk_filings_and_halts', 'Filings and halts', 'SEC filings about Kevin\'s own stocks and recent share-offering filings, and today\'s trading halts.'),
  tool('desk_headlines', 'Headlines', 'News headlines (never the story, never X posts): about Kevin\'s stocks, other stocks, and macro. With a symbol: only headlines naming that ticker. Sources that are off are named.', { type: 'object', properties: { symbol: { type: 'string', description: 'A US stock ticker in capitals' } }, additionalProperties: false }),
  tool('desk_calendar', 'Calendar', 'US economic releases (today, the next high-importance one, the next eight days) and companies reporting earnings on the next three business days.'),
  tool('desk_prep', 'Prep notes', 'Kevin\'s saved preps: the prior session\'s levels, his bias, key levels and plan notes.'),
  tool('desk_journal', 'Journal', 'Closed trades and results from the journal (imported fills): recent trades, results by day, totals. No account numbers.'),
  tool('desk_positions', 'Positions and fills', 'Open Schwab positions (symbol, quantity, average price), the fills of today, the closed trades of today and the closed-trade result for stocks against the daily stop in the rules file. No balances and no account numbers.'),
  tool('share_size', 'Share size', 'Kevin\'s share-size rule for a long stock trade, worked from the risk in his rules file: shares = risk / stop distance (rounded down), the position cap, and the 2:1 target price. Arithmetic only, not advice.', { type: 'object', properties: { entry: { type: 'number', description: 'Entry price' }, stop: { type: 'number', description: 'Stop price, below the entry' } }, required: ['entry', 'stop'], additionalProperties: false }),
];

/** A tool call as the summary's query, or a plain-words refusal. Arguments only ever become query values, checked here first. */
export function queryFor(name, args = {}) {
  const view = (v, more = {}) => ({ query: new URLSearchParams({ view: v, ...more }).toString() });
  const symbol = args.symbol == null || args.symbol === '' ? null : String(args.symbol).trim().toUpperCase();
  if (symbol !== null && !SYMBOL.test(symbol)) return { refuse: 'That does not look like a US stock ticker (capitals, at most ten characters).' };
  switch (name) {
    case 'desk_rules': return view('rules');
    case 'desk_markets': return { query: '' };
    case 'desk_market': { const m = String(args.market ?? ''); return MARKET.test(m) && m.length <= 64 ? { query: new URLSearchParams({ market: m }).toString() } : { refuse: 'A market id looks like rithmic|CME:MNQZ6 or schwab|US:NVDA. Use desk_markets to list the live ones.' }; }
    case 'desk_watch_panels': return view('watch');
    case 'desk_stock_card': return view('stock', symbol ? { symbol } : {});
    case 'desk_filings_and_halts': return view('catalysts');
    case 'desk_headlines': return view('news', symbol ? { symbol } : {});
    case 'desk_calendar': return view('calendar');
    case 'desk_prep': return view('prep');
    case 'desk_journal': return view('journal');
    case 'desk_positions': return view('positions');
    case 'share_size': {
      const price = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? String(Math.round(n * 1e4) / 1e4) : ''; }, entry = price(args.entry), stop = price(args.stop);
      return PRICE.test(entry) && PRICE.test(stop) ? view('size', { entry, stop }) : { refuse: 'An entry price and a stop price are needed, both above zero.' };
    }
    default: return { refuse: 'There is no tool named ' + String(name).slice(0, 60) + '.' };
  }
}

const pause = ms => new Promise(r => setTimeout(r, ms));
/** Whether a reply says its reader was only just woken: worth one more read a few seconds later. */
export const justWoken = body => Object.values(body?.sections || {}).some(s => s?.state === 'warming' || s?.reason === 'reader-was-idle' || s?.reason === 'card-starting');

/**
 * Read the summary once the desk allows it. A "slow down" answer is waited out once; a reader that was asleep gets up
 * to two more reads, four seconds apart, so a first question has current numbers. Returns { ok, text }.
 */
export async function readSummary(query, { fetch = globalThis.fetch, wait = pause } = {}) {
  const url = SUMMARY + (query ? '?' + query : '');
  let body = null, slowed = 0, woken = 0;
  for (;;) {
    let r;
    try { r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) }); }
    catch { return { ok: false, text: 'The desk did not answer on this PC (127.0.0.1:' + PORT + '). It is probably not running; Kevin starts it. Nothing on the desk can be seen until then.' }; }
    if (r.status === 429) { const j = await r.json().catch(() => ({})); if (++slowed > 2) { body = null; break; } await wait(Math.min(5, Number(j.retryAfterS) || 1) * 1000); continue; }
    body = await r.json().catch(() => null);
    if (!r.ok || !body) return { ok: false, text: 'The desk refused this read (' + r.status + (body?.reason ? ', ' + body.reason : '') + ').' + (body?.reason === 'market-not-watched' || body?.reason === 'market-not-live' ? ' That market is not a live market on the desk now; desk_markets lists the ones that are.' : '') };
    if (!justWoken(body) || ++woken > 2) break;
    await wait(4000);
  }
  if (!body) return { ok: false, text: 'The desk asked for fewer reads; try again in a few seconds.' };
  const { reading: _reading, ...rest } = body; // the reading rules are this server's instructions: not repeated in every result
  // The market and discovery replies give their times as UTC milliseconds and ISO text only: the reader is told to convert them.
  const utcOnly = !rest.nowCT, head = 'TradeDesk summary, read ' + (rest.nowCT || ctText(rest.generatedAtMs) || rest.generatedAt) + '. Read-only.' + (utcOnly ? ' The times inside this reply are UTC (the Ms and ISO fields): convert them to Central time when you quote them.' : '') + (rest.freshness?.status ? ' Overall: ' + rest.freshness.status + '.' : '') + (justWoken(body) ? ' Some of it was still waking up: say so, and read again shortly for current numbers.' : '');
  return { ok: true, text: head + '\n' + JSON.stringify(rest) };
}

/** One protocol message in, one reply out (null for a notification). */
export async function handle(message, deps = {}) {
  const { id, method, params } = message || {}, reply = result => ({ jsonrpc: '2.0', id, result }), fail = (code, text) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  if (typeof method !== 'string') return id === undefined ? null : fail(-32600, 'Invalid request');
  if (id === undefined || id === null) return null; // a notification (for example notifications/initialized): nothing to answer
  switch (method) {
    case 'initialize': return reply({ protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS });
    case 'tools/call': {
      const q = queryFor(params?.name, params?.arguments || {});
      if (q.refuse) return reply({ content: [{ type: 'text', text: q.refuse }], isError: true });
      const r = await readSummary(q.query, deps);
      return reply({ content: [{ type: 'text', text: r.text }], isError: !r.ok });
    }
    default: return fail(-32601, 'Method not found: ' + method.slice(0, 80));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const say = m => { if (m) process.stdout.write(JSON.stringify(m) + '\n'); };
  lines.on('line', line => {
    const text = line.trim(); if (!text) return;
    let message; try { message = JSON.parse(text); } catch { return say({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    handle(message).then(say, () => say({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32603, message: 'Internal error' } }));
  });
  lines.on('close', () => process.exit(0));
}
