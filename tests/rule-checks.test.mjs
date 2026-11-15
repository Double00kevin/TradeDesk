// Proves each rule in scripts/ci/check-rules.mjs fails when it should and stays quiet when it should.
// Order-shaped samples are built by joining pieces, so this file does not itself trip the no-order rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkAll, checkLocalOnly, checkOrders, checkPages, checkSecrets, checkWordCaps, countWords } from '../scripts/ci/check-rules.mjs';

const rules = JSON.parse(readFileSync(new URL('../scripts/ci/rules.json', import.meta.url), 'utf8'));
const file = (path, text = '') => ({ path, text });
const j = (...parts) => parts.join('');
const archive = n => Array.from({ length: n }, (_, i) => file(rules.pages.archiveFolder + 'f' + i + '.md'));
const capPages = () => Object.keys(rules.wordCaps).map(p => file(p, 'short page'));

test('no order code: catches Schwab and Rithmic order calls, in any code file', () => {
  const samples = [
    j('fetch(base + "/trader/v1/', 'accounts/" + hash + "/', 'orders")'),
    j('fetch(base + `/trader/v1/', 'accounts/${hash}/', 'orders`)'),
    j('api.post("/trader/v1/', 'accounts/" + hash + "/preview', 'Order")'),
    j('api.get("/trader/v1/', 'orders")'),
    j('const path = "/', 'orders"; api.get(base + "/trader/v1/accounts/" + hash + path)'),
    j('const body = { order', 'LegCollection: [] }'),
    j('engine.send', 'Order(params);'),
    j('engine.cancel', 'AllOrders(account);'),
    j('var p = new Limit', 'OrderParams();'),
    j('def place', '_order(symbol): pass'),
    j('send(Request', 'NewOrder)'),
    j('engine.send', 'BracketOrder(x)'),
  ];
  for (const s of samples) assert.equal(checkOrders([file('server/desk/x.mjs', s)], rules).length > 0, true, s);
});

test('no order code: ordinary desk wording passes', () => {
  const fine = 'order book; market-by-order; order flow; resting orders; depth/orders; sortOrder; zOrder; orderBy(); const orders = book.orders; /trader/v1/userPreference; /marketdata/v1/quotes; ' +
    // Reading positions and executed trades is allowed (Kevin, 2026-11-15); every order address above still is not.
    'get("/trader/v1/accounts/accountNumbers"); get("/trader/v1/accounts", { fields: "positions" }); get("/trader/v1/accounts/" + hash + "/transactions")';
  assert.deepEqual(checkOrders([file('src/desk/dom.ts', fine)], rules), []);
});

test('no order code: an exception covers only its own file and its own term', () => {
  const kept = 'scripts/rithmic_baseline/Start-OfficialSampleOrder.ps1';
  assert.deepEqual(checkOrders([file(kept, j('Sample', 'Order.NET.exe'))], rules), []);
  assert.equal(checkOrders([file('scripts/other.ps1', j('Sample', 'Order.NET.exe'))], rules).length, 1);
  assert.equal(checkOrders([file(kept, j('engine.send', 'Order(p)'))], rules).length, 1);
});

test('no order code: pages and the archive are not searched', () => {
  const s = j('engine.send', 'Order(p)');
  assert.deepEqual(checkOrders([file('docs/TAPE.md', s), file('archive/process-2026-11/old.mjs', s)], rules), []);
});

test('server local only: a listener must name 127.0.0.1', () => {
  assert.deepEqual(checkLocalOnly([file('server/hub.mjs', "server.listen(port, '127.0.0.1', () => {});")], rules), []);
  for (const s of ['server.listen(port);', 'server.listen(port, () => {});', "server.listen(port, '0.0.0.0');", 'new WebSocketServer({ port: 8080 })', 'server: { host: true }', 'vite --host', 'new TcpListener(IPAddress.Any, 9000)'])
    assert.equal(checkLocalOnly([file('server/x.mjs', s)], rules).length > 0, true, s);
  assert.deepEqual(checkLocalOnly([file('scripts/x.mjs', "'--host-resolver-rules=MAP * ~NOTFOUND'")], rules), []);
});

test('secrets out of git: catches secret-holding files and key-shaped text', () => {
  for (const p of ['.env', '.env.local', 'runtime/desk/state.json', 'server/desk.log', 'data/ticks.sqlite', 'recordings/es.csv', 'config/schwab-tokens.json', 'certs/desk.pem'])
    assert.equal(checkSecrets([file(p)], rules).length, 1, p);
  const long = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
  for (const s of ['-----BEGIN RSA PRIVATE KEY-----', 'Authorization: Bearer ' + long, `client_secret: "${long}"`, `REFRESH_TOKEN='${long}'`])
    assert.equal(checkSecrets([file('server/x.mjs', s)], rules).length, 1, s);
  assert.deepEqual(checkSecrets([file('server/x.mjs', "const password = readCredential('desk'); headers.Authorization = 'Bearer ' + token; client_secret: 'x'")], rules), []);
});

test('word caps: over the cap fails, at the cap passes, a missing page fails', () => {
  const page = n => Array(n).fill('word').join(' ');
  const other = capPages().filter(f => f.path !== 'NOTES.md');
  assert.deepEqual(checkWordCaps([file('NOTES.md', page(700)), ...other], rules), []);
  assert.equal(checkWordCaps([file('NOTES.md', page(701)), ...other], rules).length, 1);
  assert.equal(checkWordCaps(other, rules).length, 1);
  assert.equal(countWords('ADVN − DECN → ES | 2 — ok'), 5);
});

test('no new pages: a new page anywhere fails, docs/ and the archive are locked', () => {
  const base = [...rules.pages.allowed.map(p => file(p)), ...archive(rules.pages.archiveFileCount)];
  assert.deepEqual(checkPages(base, rules), []);
  for (const p of ['PLAN.md', 'docs/STATUS.md', 'docs/plan.txt', 'scripts/HANDOFF.md', 'src/desk/notes.md'])
    assert.equal(checkPages([...base, file(p)], rules).length, 1, p);
  // A plan in another file type, with no file type, or as a new top-level file of any kind.
  for (const p of ['STATUS.txt', 'scripts/handoff-notes.txt', 'server/desk/plan.docx', 'src/TODO', 'tests/review.pdf', 'PLAN', 'roadmap.html', 'scripts/notes.RST'])
    assert.equal(checkPages([...base, file(p)], rules).length, 1, p);
  // Ordinary new code and data files are not pages.
  assert.deepEqual(checkPages([...base, file('src/desk/panels/breadth.ts'), file('server/desk/scan.mjs'), file('tests/fixtures/x.json')], rules), []);
  assert.equal(checkPages([...base, file(rules.pages.archiveFolder + 'new-plan.md')], rules).length, 1);
  assert.equal(checkPages([...base, file('archive/elsewhere/plan.md')], rules).length, 2);
});

test('a clean set of files passes every rule', () => {
  const clean = [...capPages(), ...rules.pages.allowed.filter(p => !(p in rules.wordCaps)).map(p => file(p)), ...archive(rules.pages.archiveFileCount), file('server/hub.mjs', "server.listen(port, '127.0.0.1', () => {});")];
  assert.deepEqual(checkAll(clean, rules), []);
});
