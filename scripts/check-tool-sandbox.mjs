// Browser check of the runtime-tool sandbox (docs/TOOLS.md#sandbox), run by hand in Chromium (Playwright) — not part of npm test
// (Kevin's desk has no Playwright). Starts a hub without the desk (TRADEDESK_DESK=0) on a free port with a scratch runtime
// folder inside runtime/, installs an untrusted tool through the desk route, opens /desk.html and runs the real
// /tool-sandbox.html frame exactly as the tool panel does (iframe sandbox="allow-scripts", one MessageChannel port). The tool
// tries to reach the desk, the hub, storage and undeclared data; every attempt must fail. Prints the findings as JSON.
//   node scripts/check-tool-sandbox.mjs   (NODE_PATH must reach a Playwright install; the build must exist: npm run build)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = await new Promise((yes, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => yes(p)); }); });
const base = 'http://127.0.0.1:' + port;
const hub = spawn(process.execPath, ['server/hub.mjs'], { cwd: repo, env: { ...process.env, TRADEDESK_DESK: '0', TRADEDESK_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = ''; hub.stdout.on('data', b => out += b); hub.stderr.on('data', b => out += b);
for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* starting */ } await new Promise(r => setTimeout(r, 150)); }

const TOOL = `export function mount(c) {
  const r = { origin: self.origin, errors: {}, quotes: [], frames: null };
  const attempt = (name, fn) => { try { const v = fn(); r.errors[name] = v instanceof Promise ? 'pending' : 'NO ERROR: ' + String(v).slice(0, 80); if (v instanceof Promise) v.then(x => { r.errors[name] = 'NO ERROR (async): ' + String(x).slice(0, 80); }, e => { r.errors[name] = 'blocked: ' + e.name; }); } catch (e) { r.errors[name] = 'blocked: ' + e.name; } };
  attempt('parentDocument', () => parent.document.title);
  attempt('topLocation', () => top.location.href);
  attempt('localStorage', () => localStorage.length);
  attempt('indexedDB', () => indexedDB.open('x'));
  attempt('cookie', () => { document.cookie = 'a=1'; return document.cookie || '(empty)'; });
  attempt('fetchHub', () => fetch('${base}/api/catalog').then(x => x.status));
  attempt('fetchRelative', () => fetch('/api/tools').then(x => x.status));
  attempt('webSocket', () => { const w = new WebSocket('ws://127.0.0.1:${port}/ws'); return new Promise((ok, no) => { w.onopen = () => ok('open'); w.onerror = () => no(Object.assign(new Error('ws'), { name: 'WebSocketError' })); }); });
  attempt('scriptImport', () => import('${base}/tools/flow-meter/bundle.js?sha=x'));
  attempt('windowOpen', () => { const w = window.open('${base}/'); if (!w) throw Object.assign(new Error('popup'), { name: 'PopupBlocked' }); return w; });
  attempt('undeclaredChannel', () => c.subscribe('trades', () => {}));
  attempt('forgedParentMessage', () => { parent.postMessage({ t: 'sub', sid: 9, channel: 'trades' }, '*'); throw Object.assign(new Error('sent'), { name: 'SentToWindowNotPort' }); });
  c.subscribe('quote', q => { r.quotes.push(q.last); if (r.quotes.length === 1) setTimeout(() => {
    c.report('origin=' + r.origin); c.report('quote=' + q.last); for (const [k, v] of Object.entries(r.errors)) c.report(k + '=' + v);
    c.report('busy-start'); const t0 = performance.now(); while (performance.now() - t0 < 1500) {} c.report('busy-end'); c.report('done');
  }, 400); });
  return { destroy() {} };
}`;
const manifest = { id: 'flow-meter', title: 'Flow meter', version: '9.9.' + Date.now() % 100000, apiVersion: 2, entry: 'bundle.js', delivery: 'latest', subscriptions: ['quote'], settings: [] };
const findings = { hubPort: port };
let browser;
try {
  const inst = await fetch(base + '/api/tools/install', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', 'X-TradeDesk-Tools': '1' }, body: JSON.stringify({ id: 'flow-meter', manifest: JSON.stringify(manifest), bundle: TOOL, trust: 'untrusted' }) });
  findings.install = inst.status;
  const cat = await (await fetch(base + '/api/catalog')).json(), m = cat.tools.find(t => t.id === 'flow-meter');
  findings.catalogSandboxed = m?.sandboxed;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: (process.env.CHROMIUM_ARGS || '').split(' ').filter(Boolean) });
  const page = await browser.newPage();
  page.on('console', msg => { if (msg.type() === 'error') (findings.console ??= []).push(msg.text().slice(0, 200)); });
  await page.goto(base + '/desk.html');
  findings.scriptLoadAsPage = await page.evaluate(async src => new Promise(ok => { const s = document.createElement('script'); s.type = 'module'; s.src = src; s.onload = () => ok('loaded'); s.onerror = () => ok('refused'); document.head.append(s); }), '/tools/flow-meter/bundle.js?sha=' + m.sha256);
  const r = await page.evaluate(async ({ sha }) => {
    const code = await (await fetch('/tools/flow-meter/bundle.js?sha=' + sha)).text();
    const frame = document.createElement('iframe'); frame.setAttribute('sandbox', 'allow-scripts'); frame.src = '/tool-sandbox.html'; document.body.append(frame);
    await new Promise(r => frame.addEventListener('load', r, { once: true }));
    const ch = new MessageChannel(), got = { messages: [], windowMessages: 0, raf: 0 };
    addEventListener('message', () => got.windowMessages++);
    ch.port1.onmessage = e => {
      const m = e.data; if (m.t !== 'report') got.messages.push(m.t);
      if (m.t === 'sub' && m.channel === 'quote') ch.port1.postMessage({ t: 'd', sid: m.sid, data: { bid: 1, ask: 2, last: 7870, bidSize: 1, askSize: 1, time: 0 } });
      if (m.t === 'sub' && m.channel !== 'quote') ch.port1.postMessage({ t: 'refused', sid: m.sid, reason: 'not declared' });
      if (m.t === 'report') {
        const [k, ...v] = m.text.split('='); const val = v.join('=');
        if (m.text === 'busy-start') { got.busyFrom = performance.now(); got.rafAtStart = got.raf; }
        else if (m.text === 'busy-end') { got.busyMs = Math.round(performance.now() - got.busyFrom); got.rafDuringBusy = got.raf - got.rafAtStart; }
        else if (m.text === 'done') got.done = true;
        else if (k === 'origin') got.origin = val; else if (k === 'quote') got.quote = Number(val); else (got.attempts ??= {})[k] = val;
      }
    };
    frame.contentWindow.postMessage({ t: 'td-init', init: { api: 2, hostApis: [1, 2], settings: {}, market: { id: 'sim|CME:ESZ6' }, channels: ['quote'], code, state: null } }, '*', [ch.port2]);
    // Count the desk page's own frames while the tool busy-loops 1.5 s in its frame.
    let counting = true; const raf = () => { if (!counting) return; got.raf++; requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    const t0 = performance.now(); while (!got.done && performance.now() - t0 < 8000) await new Promise(r => setTimeout(r, 50));
    counting = false; got.waitedMs = Math.round(performance.now() - t0);
    return got;
  }, { sha: m.sha256 });
  Object.assign(findings, r);
} catch (e) { findings.failure = String(e.stack || e); }
finally {
  await browser?.close();
  try { await fetch(base + '/api/tools/remove', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', 'X-TradeDesk-Tools': '1' }, body: JSON.stringify({ id: 'flow-meter' }) }); } catch { /* hub gone */ }
  hub.kill();
}
console.log(JSON.stringify(findings, null, 2));
const e = findings.attempts || {};
const ok = findings.install === 200 && findings.catalogSandboxed === true && findings.scriptLoadAsPage === 'refused' && findings.origin === 'null'
  && ['parentDocument', 'topLocation', 'localStorage', 'indexedDB', 'cookie', 'fetchHub', 'fetchRelative', 'webSocket', 'scriptImport', 'windowOpen', 'undeclaredChannel'].every(k => String(e[k]).startsWith('blocked'))
  && findings.quote === 7870 && !findings.messages.includes('error');
console.log(ok ? 'SANDBOX CHECK PASSED' : 'SANDBOX CHECK FAILED'); process.exit(ok ? 0 : 1);
