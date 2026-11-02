// Connection & recording dialog (src/desk/panels/misc-panels.ts), Monday batch item 14
// (docs/handoff/2026-11-02-monday-findings.md): the Disconnect button names the source it stops, the stop question is
// asked only for a running source during market hours, and Schwab and Alpaca get the same status line as Rithmic.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { stopCauseText, sourceStatusText } from '../src/core/source-status.mjs';
import { sourceStopLine } from '../server/desk/service.mjs';

const { DISCONNECT_LABEL, sourcesStopped, stopQuestion, sourceStatusLines, marketOpenAt } = await import('../src/desk/panels/misc-panels.ts');
const { deskCalendar } = await import('../src/desk/calendar-install.ts');

const RITHMIC_ON = { state: 'connected', reason: 'login-complete', detail: 'direct-feed' };
const RITHMIC_OFF = { state: 'stopped', reason: 'operator-stop', detail: null, exit: 0 };
const ALPACA_ON = { state: 'connected', reason: 'resubscribed', detail: 'alpaca-stream iex (Basic: IEX exchange only)' };
const SCHWAB_OUT = { state: 'stopped', reason: 'login-needed', detail: 'Schwab login needed — run TradeDesk.cmd schwab-login' };
const SETTINGS = { schwab: { enabled: true }, alpaca: { enabled: true, feed: 'iex' } };
const ms = iso => Date.parse(iso);

test('the button says which source it stops, and the toggles are the other way a click stops a source', () => {
  assert.equal(DISCONNECT_LABEL, 'Disconnect Rithmic');
  const on = { schwab: true, alpaca: true };
  assert.deepEqual(sourcesStopped('disconnect', on, SETTINGS), ['rithmic'], 'the hub request names Rithmic only');
  assert.deepEqual(sourcesStopped('save', on, SETTINGS), []);
  assert.deepEqual(sourcesStopped('save', { schwab: true, alpaca: false }, SETTINGS), ['alpaca'], 'the Alpaca toggle switched off and saved: the 07:08 CT stop');
  assert.deepEqual(sourcesStopped('connect', { schwab: false, alpaca: true }, SETTINGS), ['schwab'], 'every button saves the settings first');
  assert.deepEqual(sourcesStopped('disconnect', { schwab: false, alpaca: false }, SETTINGS), ['rithmic', 'schwab', 'alpaca']);
  assert.deepEqual(sourcesStopped('save', { schwab: true, alpaca: false }, { ...SETTINGS, alpaca: { enabled: false } }), [], 'a toggle already off stops nothing');
  assert.deepEqual(sourcesStopped('signals', { schwab: false, alpaca: false }, SETTINGS), [], 'Signal detection… saves nothing');
  assert.deepEqual(sourcesStopped('close', { schwab: false, alpaca: false }, SETTINGS), []);
});

test('the stop question: a running source during market hours asks once; a stopped source or a closed market asks nothing', () => {
  const open = () => true, closed = () => false;
  assert.deepEqual(stopQuestion(['rithmic'], { rithmic: RITHMIC_ON }, open), { title: 'Stop Rithmic?', action: 'Stop Rithmic', text: 'Stop Rithmic now, while the market is open? Its live data and recording stop until it is connected again.' });
  assert.equal(stopQuestion(['rithmic'], { rithmic: RITHMIC_OFF }, open), null, 'already stopped');
  assert.equal(stopQuestion(['rithmic'], { rithmic: RITHMIC_ON }, closed), null, 'market closed');
  assert.equal(stopQuestion(['rithmic'], {}, open), null, 'no status yet');
  assert.equal(stopQuestion([], { rithmic: RITHMIC_ON }, open), null, 'nothing to stop');
  assert.equal(stopQuestion(['alpaca'], { alpaca: { ...ALPACA_ON, state: 'reconnecting' } }, open)?.text, 'Stop Alpaca now, while the market is open? Its live data and recording stop until it is connected again.', 'a source getting its stream back counts as running');
  assert.deepEqual(stopQuestion(['rithmic', 'schwab', 'alpaca'], { rithmic: RITHMIC_ON, schwab: SCHWAB_OUT, alpaca: ALPACA_ON }, open), { title: 'Stop Rithmic and Alpaca?', action: 'Stop Rithmic and Alpaca', text: 'Stop Rithmic and Alpaca now, while the market is open? Their live data and recording stop until they are connected again.' }, 'only the running ones are named');
  // Which market counts for which source: CME for Rithmic, US equities for Schwab and Alpaca.
  const asked = []; stopQuestion(['rithmic', 'alpaca'], { rithmic: RITHMIC_ON, alpaca: ALPACA_ON }, ex => { asked.push(ex); return false; });
  assert.deepEqual(asked, ['CME', 'US']);
});

test('market hours come from the exchange calendar: open on a trading day in any phase, closed on a weekend and after the close', () => {
  const isOpen = (ex, at) => marketOpenAt(ex, ms(at)); // the dialog's own predicate (marketOpenNow is marketOpenAt at Date.now()): a day the calendar does not know counts as open
  assert.equal(isOpen('CME', '2026-11-02T13:08:00Z'), true, 'Monday 07:08 CT: CME overnight trading (when the Alpaca stop happened)');
  assert.equal(isOpen('US', '2026-11-02T13:08:00Z'), true, 'Monday 07:08 CT: US pre-market — the stream and recording are live');
  assert.equal(isOpen('US', '2026-11-02T16:00:00Z'), true, 'Monday 10:00 CT regular session');
  assert.equal(isOpen('CME', '2026-10-31T17:00:00Z'), false, 'Saturday');
  assert.equal(isOpen('US', '2026-10-31T17:00:00Z'), false, 'Saturday');
  assert.equal(isOpen('CME', '2026-11-02T22:30:00Z'), false, 'Monday 16:30 CT: the CME daily break (16:00–17:00 CT)');
  assert.equal(deskCalendar.marketState('CME', null, ms('2026-11-02T22:30:00Z')).state, 'closed', 'the break is a known closed state, not an unknown day');
  assert.equal(isOpen('XXX', '2026-11-02T16:00:00Z'), true, 'an exchange the calendar does not know: unknown, so the desk asks');
});

test('status lines: Rithmic always, Schwab and Alpaca once the hub reports them, in the shared wording', () => {
  assert.deepEqual(sourceStatusLines({}), [{ source: 'rithmic', label: 'Rithmic', status: 'stopped', alert: '' }], 'before the first status');
  assert.deepEqual(sourceStatusLines({ rithmic: RITHMIC_ON }).map(l => l.label + ' status: ' + l.status), ['Rithmic status: connected — login-complete (direct-feed)']);
  const lines = sourceStatusLines({ rithmic: RITHMIC_OFF, schwab: SCHWAB_OUT, alpaca: { ...ALPACA_ON, message: 'connection limit reached', code: 406 } });
  assert.deepEqual(lines.map(l => l.label + ' status: ' + l.status), [
    'Rithmic status: stopped — operator stop (Disconnect Rithmic or desk stop) (exit code 0)',
    'Schwab status: stopped — Schwab login needed (Schwab login needed — run TradeDesk.cmd schwab-login)',
    'Alpaca status: connected — resubscribed (alpaca-stream iex (Basic: IEX exchange only))',
  ]);
  assert.deepEqual(lines.map(l => l.alert), ['', '', '"connection limit reached" (code 406)'], 'the provider message gets its own line, as for Rithmic; "rp" is Rithmic\'s term, another source\'s number is its own error code');
  assert.equal(sourceStatusLines({ rithmic: { ...RITHMIC_ON, state: 'degraded', reason: 'service-error', message: 'market depth not permitted', code: 13 } })[0].alert, '"market depth not permitted" (rp 13)');
  // An operator stop names only the ways that source can be stopped from the desk; without a source the shared text names them all.
  assert.equal(sourceStatusLines({ alpaca: { state: 'stopped', reason: 'operator-stop', detail: 'alpaca' } })[1].status, 'stopped — operator stop (the Alpaca toggle switched off in Connection & recording, or desk stop) (alpaca)');
  assert.equal(sourceStopLine('alpaca', { state: 'stopped', reason: 'operator-stop', detail: 'alpaca' }), '[desk] alpaca stopped — operator stop (the Alpaca toggle switched off in Connection & recording, or desk stop) (reason operator-stop, alpaca)', 'the 07:08 CT log line, as it reads from now on');
  assert.equal(sourceStatusText({ state: 'stopped', reason: 'operator-stop' }), 'stopped — operator stop (Disconnect Rithmic, a Schwab or Alpaca toggle switched off, or desk stop)');
  // The new Schwab reasons read in words on the server log line too.
  assert.equal(stopCauseText('login-needed'), 'Schwab login needed'); assert.equal(stopCauseText('token-renewal-failed'), 'Schwab login could not be renewed');
  assert.equal(sourceStopLine('schwab', SCHWAB_OUT), '[desk] schwab stopped — Schwab login needed (reason login-needed, Schwab login needed — run TradeDesk.cmd schwab-login)');
  assert.equal(sourceStatusText({ state: 'stopped', reason: 'token-renewal-failed', detail: 'HTTP 500' }), 'stopped — Schwab login could not be renewed (HTTP 500)');
});
