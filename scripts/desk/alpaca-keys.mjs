// Alpaca API keys for TradeDesk (run by `TradeDesk.cmd alpaca-keys`). Kevin runs this himself: the key id and
// secret are typed hidden and saved only in Windows Credential Manager (target com.tradedesk.local.alpaca/api_keys),
// read at runtime by server/desk/alpaca.mjs through runtime/desk/bin/TradeDesk.CredStore.exe. Nothing is sent
// anywhere by this script: no Alpaca call, no account action, no plan change. Market data only.
//
//   node scripts/desk/alpaca-keys.mjs            save or replace the keys (interactive, hidden input)
//   node scripts/desk/alpaca-keys.mjs --status   prints ok | keys-needed
//   node scripts/desk/alpaca-keys.mjs --forget   replaces the saved keys with an empty bundle (the desk then reports keys-needed)

import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WindowsCredStore } from '../../server/desk/credstore.mjs';
import { ALPACA_TARGET, keysBundle, parseKeys, keysState } from '../../server/desk/alpaca.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const store = new WindowsCredStore(join(repo, 'runtime', 'desk', 'bin', 'TradeDesk.CredStore.exe'));

async function saved() { try { return parseKeys(await store.read(ALPACA_TARGET)); } catch { return null; } }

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
  if (process.argv.includes('--status')) { process.stdout.write(keysState(await saved())); return 0; }
  if (!store.available()) { console.log('The TradeDesk credential helper is missing; run TradeDesk.cmd rebuild first.'); return 2; }
  if (process.argv.includes('--forget')) { await store.write(ALPACA_TARGET, '{}'); console.log('Alpaca keys forgotten. The desk reports "keys needed" until you save new ones.'); return 0; }
  console.log('Alpaca API keys for TradeDesk (market data only: stock trades, quotes and bars; the paper account’s keys work).');
  if (await saved()) console.log('Keys are already saved; the ones you enter now replace them.');
  console.log('From the Alpaca dashboard, API Keys (right sidebar): generate or regenerate a key, then paste it here. They are saved only in Windows Credential Manager.');
  const key_id = (await ask('API key ID (hidden): ', true)).trim();
  const secret_key = (await ask('API secret key (hidden): ', true)).trim();
  await store.write(ALPACA_TARGET, keysBundle({ key_id, secret_key }));
  console.log('\nAlpaca keys saved. Start or restart the desk (or enable Alpaca in Connection & recording); the feed setting chooses iex (Basic) or sip (Algo Trader Plus).');
  return 0;
}

const MESSAGES = {
  'invalid-alpaca-keys': 'Both values are needed.',
  'invalid-alpaca-key-id': 'That key ID is not usable (empty, too long or has spaces).',
  'invalid-alpaca-secret': 'That secret key is not usable (empty, too long or has control characters).',
  'credential-write-failed': 'Windows Credential Manager refused the write.',
  'credential-helper-unavailable': 'The TradeDesk credential helper is missing; run TradeDesk.cmd rebuild first.',
  cancelled: 'Cancelled.',
};
main().then(code => process.exit(code), e => { console.log(MESSAGES[e.message] || 'Saving the Alpaca keys failed: ' + e.message); process.exit(2); });
