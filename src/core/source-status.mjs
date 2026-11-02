// Source status wording shared by the desk server (log line) and the browser (source chip, connection dialog).

/**
 * A provider alert's own text and code as one phrase: `"text" (rp N)`, `"text"` or `rp N`; '' when there is neither.
 * The text is the provider's, quoted as received (the bridge has already cleaned and bounded it). `rp N` is Rithmic's
 * return-code term; for another source (`source` given and not rithmic) the number is that provider's own error code,
 * written `code N` (Alpaca: `"auth failed" (code 402)`).
 * @param {{ message?: string | null, code?: number | null } | null | undefined} s @param {string | null} [source]
 */
export function sourceAlertText(s, source = null) {
  const text = s?.message ? '"' + s.message + '"' : '', code = s?.code != null ? (source && source !== 'rithmic' ? 'code ' : 'rp ') + s.code : '';
  return text && code ? text + ' (' + code + ')' : text || code;
}

/**
 * Plain words for why a source stopped, exited or is restarting (docs/LIVE_PROTOCOL.md#bridge-supervision): the bridge's
 * own stop reasons (Worker.cs, Bootstrap.cs) and the supervisor's exit / launch reasons (server/desk/bridge.mjs).
 */
export const STOP_CAUSES = {
  'operator-stop': 'operator stop (Disconnect Rithmic, a Schwab or Alpaca toggle switched off, or desk stop)',
  'server-heartbeat-lost': 'hub heartbeat lost',
  'login-rejected': 'login rejected',
  'forced-logout': 'forced logout',
  'administrative-error': 'ended by Rithmic (login failed, forced logout or shutdown signal)',
  'credentials-missing': 'no saved R|Trader Pro login',
  'market-data-unrecovered': 'market data not recovered within 3 minutes',
  'control-pipe-failure': 'control pipe to the hub failed',
  'login-timeout': 'login timed out',
  'aggregator-timeout': 'feed check timed out',
  'sdk-error': 'R|API error',
  'bootstrap-refused': 'bridge refused to start',
  'request-version': 'bridge refused to start (protocol version)',
  'request-contract': 'bridge refused to start (request)',
  refused: 'bridge refused to start',
  deadline: 'bridge deadline reached',
  disconnected: 'connection lost',
  stopped: 'bridge exited without a reason',
  'launch-failed': 'bridge could not be launched',
  'bridge-not-built': 'bridge not built',
  'windows-required': 'needs Windows',
  'connection-config-missing': 'connection settings missing',
  'not-started': 'not started',
  // Alpaca (server/desk/alpaca.mjs)
  'keys-needed': 'no saved Alpaca keys (run TradeDesk.cmd alpaca-keys)',
  'keys-rejected': 'Alpaca refused the saved keys',
  'feed-not-in-plan': 'the chosen Alpaca feed is not in the plan',
  'connection-limit': 'Alpaca connection limit: another application holds the stream',
  'stream-closed': 'stream closed',
  'stream-stalled': 'stream stalled',
  'slow-client': 'Alpaca disconnected a slow client',
  'auth-timeout': 'Alpaca authentication timed out',
  'connect-failed': 'could not connect to Alpaca',
  'stream-error': 'Alpaca stream error',
  // Schwab (server/desk/schwab.mjs)
  'login-needed': 'Schwab login needed',
  'token-renewal-failed': 'Schwab login could not be renewed',
};
/** The sources' names as the desk writes them (the connection dialog's status lines, the stop question). */
export const SOURCE_LABELS = { rithmic: 'Rithmic', schwab: 'Schwab', alpaca: 'Alpaca', sim: 'Simulator' };
/** Plain words for a market's aggressor-side provenance (DeskService.SIDE_BASIS; shown in Session stats). */
export const SIDE_BASIS_TEXT = {
  'exchange-stated': 'exchange-stated (the feed reports the aggressor; a blank side stays unknown)',
  'inferred-quote-rule': 'INFERRED by the quote rule (at or above the ask = buy, at or below the bid = sell, inside the spread = unknown); not exchange-stated',
  none: 'none (level 1: no individual trades)',
  synthetic: 'synthetic (simulator)',
};
export function sideBasisText(basis) { if (!basis) return 'unknown'; const b = String(basis); if (SIDE_BASIS_TEXT[b]) return SIDE_BASIS_TEXT[b]; return b; }
/** The operator-stop cause per source: only the ways that source can be stopped from the desk (the shared text names them all). */
const OPERATOR_STOP = { rithmic: 'operator stop (Disconnect Rithmic or desk stop)', schwab: 'operator stop (the Schwab toggle switched off in Connection & recording, or desk stop)', alpaca: 'operator stop (the Alpaca toggle switched off in Connection & recording, or desk stop)', sim: 'operator stop' };
/**
 * The plain cause for a stop/exit reason id; an unknown id is returned as received (`exit-N` as "bridge exited with code N").
 * `source` (rithmic, schwab, alpaca, sim), when known, narrows an operator stop to the ways that source can be stopped.
 * @param {string | null | undefined} reason @param {string | null} [source]
 */
export function stopCauseText(reason, source = null) {
  if (reason == null || reason === '') return '';
  if (reason === 'operator-stop' && source && Object.hasOwn(OPERATOR_STOP, source)) return OPERATOR_STOP[source];
  if (Object.hasOwn(STOP_CAUSES, reason)) return STOP_CAUSES[reason];
  const m = /^exit-(-?\d+|null)$/.exec(reason);
  return m ? 'bridge exited with code ' + m[1] : String(reason);
}
const STOPPED = new Set(['stopped', 'error', 'unavailable']);

/**
 * One line for a source status: `state — reason (detail): "text" (rp N)`. A stop, error or unavailable state, and a
 * restart after the bridge process ended (status with an exit code), name their cause in words, with the exit code:
 * `stopped — operator stop (Disconnect Rithmic, a Schwab or Alpaca toggle switched off, or desk stop) (exit code 0)`, `reconnecting — hub heartbeat lost — restarting
 * (restart in 5s; exit code 0)`. Other states keep the reason id as sent (`degraded — service-error (market-data)`).
 * @param {any} s @param {string | null} [source] the source name, when known (narrows an operator stop's wording)
 */
export function sourceStatusText(s, source = null) {
  if (!s) return 'stopped';
  const alert = sourceAlertText(s, source), state = s.state || 'stopped', exited = s.exit !== undefined; // null: ended without a code (killed)
  const named = STOPPED.has(state) || (state === 'reconnecting' && exited);
  const reason = !s.reason ? '' : named ? stopCauseText(s.reason, source) + (state === 'reconnecting' ? ' — restarting' : '') : s.reason;
  const notes = [s.detail, exited ? (s.exit === null ? 'no exit code' : 'exit code ' + s.exit) : null].filter(x => x != null && x !== '');
  return state + (reason ? ' — ' + reason : '') + (notes.length ? ' (' + notes.join('; ') + ')' : '') + (alert ? ': ' + alert : '');
}

/**
 * The source chip's own words: the state, and for a stop, error, unavailable state or a restart after an exit, the
 * cause without its explanation: `stopped — operator stop`, `reconnecting — hub heartbeat lost — restarting`.
 * @param {any} s @param {string | null} [source]
 */
export function sourceChipText(s, source = null) {
  const state = s?.state || 'stopped', exited = s?.exit !== undefined;
  if (!s?.reason || !(STOPPED.has(state) || (state === 'reconnecting' && exited)) || s.reason === 'not-started') return state;
  return state + ' — ' + stopCauseText(s.reason, source).replace(/ \(.*\)$/, '') + (state === 'reconnecting' ? ' — restarting' : '');
}

/** The DOM footer's book wording: "price book refused (rp N)" while a refused image left the book empty. */
export function bookStateText(state, refused) {
  return state === 'empty' && refused != null ? 'price book refused (rp ' + refused + ')' : 'book ' + state;
}
