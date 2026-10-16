// Schwab login for TradeDesk (run by `TradeDesk.cmd schwab-login`, or offered by the launcher).
// Schwab requires a fresh browser login every 7 days; between logins the desk renews the
// 30-minute access token by itself. The login is saved only in Windows Credential Manager
// (target com.tradedesk.local.schwab/oauth_token, the entry TradeDesk's Python tools also use).
//
//   node scripts/desk/schwab-login.mjs            interactive login
//   node scripts/desk/schwab-login.mjs --status   prints ok | expiring | login-needed

import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WindowsCredStore } from '../../server/desk/credstore.mjs';
import { SCHWAB_TARGET, REFRESH_DAYS, parseBundle, loginState, validateConfig, authorizationUrl, callbackCode, exchangeCode, bundle } from '../../server/desk/schwab.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const store = new WindowsCredStore(join(repo, 'runtime', 'desk', 'bin', 'TradeDesk.CredStore.exe'));
const DEFAULT_REDIRECT = 'https://127.0.0.1:8182';

async function saved() { try { return parseBundle(await store.read(SCHWAB_TARGET)); } catch { return null; } }

function ask(prompt, hidden = false) {
  return new Promise((resolve, reject) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    if (!hidden || !stdin.isTTY) {
      let text = ''; stdin.setEncoding('utf8'); stdin.resume();
      const onData = d => { text += d; const i = text.indexOf('\n'); if (i >= 0) { stdin.off('data', onData); stdin.pause(); resolve(text.slice(0, i).replace(/\r$/, '')); } };
      stdin.on('data', onData); return;
    }
    let text = ''; stdin.setRawMode(true); stdin.setEncoding('utf8'); stdin.resume();
    const onData = chunk => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); process.stdout.write('\n'); resolve(text); return; }
        if (ch === '\u0003') { stdin.setRawMode(false); process.stdout.write('\n'); reject(Error('cancelled')); return; }
        if (ch === '\u0008' || ch === '\u007f') { if (text) { text = text.slice(0, -1); process.stdout.write('\b \b'); } continue; }
        text += ch; process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  if (process.argv.includes('--status')) { process.stdout.write(loginState(await saved())); return 0; }
  if (!store.available()) { console.log('The TradeDesk credential helper is missing; run TradeDesk.cmd rebuild first.'); return 2; }
  console.log('Schwab login for TradeDesk (market data only: quotes, charts, option chains).');
  const previous = await saved();
  let config = previous?.client_config;
  if (config) console.log('Using the Schwab app saved with your last login.');
  else {
    console.log('Enter your Schwab developer app details (from developer.schwab.com → Dashboard → your app). They are saved only in Windows Credential Manager.');
    const client_id = (await ask('App key (client ID, hidden): ', true)).trim();
    const client_secret = (await ask('App secret (hidden): ', true)).trim();
    const redirect_uri = (await ask(`Callback URL [${DEFAULT_REDIRECT}]: `)).trim() || DEFAULT_REDIRECT;
    config = validateConfig({ client_id, client_secret, redirect_uri, scopes: '' });
  }
  const state = randomBytes(24).toString('base64url'), url = authorizationUrl(config, state);
  console.log('\nOpening Schwab in your browser. Log in and approve.');
  console.log('Afterwards the browser shows an error page at ' + config.redirect_uri + ' — that is expected.');
  console.log('Copy the WHOLE address from the browser\'s address bar and paste it here.\n');
  try { spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref(); } catch { console.log('Open this address yourself:\n' + url + '\n'); }
  const returned = await ask('Address from the browser (hidden): ', true);
  const code = callbackCode(returned, config.redirect_uri, state);
  const token = await exchangeCode(config, code);
  await store.write(SCHWAB_TARGET, bundle(config, token));
  const until = new Date(Date.parse(token.refresh_issued_at) + REFRESH_DAYS * 86400e3);
  console.log(`\nSchwab login saved. It is good until about ${until.toLocaleString()} (Schwab's 7-day limit); TradeDesk will ask again before then.`);
  return 0;
}

const MESSAGES = {
  'invalid-callback': 'That address could not be read. Copy the whole address bar and try again.',
  'callback-mismatch': 'That address is not the app\'s callback URL. Copy the address of the page Schwab sent you to.',
  'callback-refused': 'Schwab did not return a login code (login cancelled or refused).',
  'state-mismatch': 'That address belongs to a different login attempt. Start again.',
  'token-refused': 'Schwab refused the login code (it expires quickly). Run TradeDesk.cmd schwab-login again and paste the address right away.',
  cancelled: 'Cancelled.',
};
main().then(code => process.exit(code), e => { console.log(MESSAGES[e.message] || 'Schwab login failed: ' + e.message); process.exit(2); });
