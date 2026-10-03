import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, readdir } from 'node:fs/promises';
import { resolve, dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog } from './catalog.mjs';
import { syntheticDataset, validateDataset } from '../src/math.mjs';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtime = resolve(repo, 'runtime');
if (runtime === repo || !runtime.startsWith(repo + sep)) throw Error('Runtime must stay inside this new repository');
const port = Number(process.env.TRADEDESK_PORT || 8740);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port');
const origin = `http://127.0.0.1:${port}`;
await mkdir(runtime, { recursive: true });
const fixtureDir = join(runtime, 'fixtures');
const toolDir = join(runtime, 'tools');
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
async function datasets() {
  const all = [syntheticDataset()];
  let files = []; try { files = await readdir(fixtureDir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const name of files.filter(f => /^[a-z0-9-]+\.json$/.test(f))) all.push(validateDataset(JSON.parse(await readFile(join(fixtureDir, name), 'utf8'))));
  return all;
}
export function validateLayout(value) {
  if (!value || value.version !== 1 || typeof value.dataset !== 'string' || value.dataset.length > 80 || ![60, 300, 900].includes(value.timeframe) || !Number.isInteger(value.cursor) || value.cursor < 1 || !Array.isArray(value.tools) || value.tools.length > 12) throw Error('Invalid layout');
  const instances = new Set();
  for (const tool of value.tools) {
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(tool.instance) || instances.has(tool.instance) || !/^[a-z][a-z0-9-]{0,47}$/.test(tool.type) || !tool.settings || Array.isArray(tool.settings) || typeof tool.settings !== 'object' || JSON.stringify(tool.settings).length > 2048) throw Error('Invalid tool layout');
    instances.add(tool.instance);
    for (const [key, val] of Object.entries(tool.settings)) if (!/^[a-z][a-zA-Z0-9]{0,31}$/.test(key) || !['string', 'number', 'boolean'].includes(typeof val) || (typeof val === 'number' && !Number.isFinite(val))) throw Error('Invalid tool setting');
  }
  return value;
}
async function body(req) {
  let text = ''; for await (const chunk of req) { text += chunk; if (text.length > 32768) throw Error('Request too large'); } return JSON.parse(text);
}
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', csp); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store');
  const send = (status, data, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
  try {
    if (req.headers.host !== `127.0.0.1:${port}`) return send(400, { error: 'Invalid Host' });
    if (req.headers.origin && req.headers.origin !== origin) return send(403, { error: 'Foreign Origin refused' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'Cross-site request refused' });
    const url = new URL(req.url, origin);
    if (url.pathname === '/api/health') return send(200, { mode: 'offline', providers: [], pid: process.pid, runtime: 'TradeDesk runtime', apiVersion: 1 });
    if (url.pathname === '/api/datasets') return send(200, (await datasets()).map(({ bars, ...meta }) => ({ ...meta, count: bars.length })));
    if (url.pathname === '/api/history') { const data = (await datasets()).find(d => d.id === url.searchParams.get('dataset')); return data ? send(200, data) : send(404, { error: 'Unknown dataset' }); }
    if (url.pathname === '/api/catalog') return send(200, await catalog(toolDir));
    if (url.pathname === '/api/layout') {
      const path = join(runtime, 'layout.json');
      if (req.method === 'GET') { try { return send(200, validateLayout(JSON.parse(await readFile(path, 'utf8')))); } catch (e) { if (e.code === 'ENOENT') return send(200, null); throw e; } }
      if (req.method === 'PUT') {
        if (req.headers.origin !== origin) return send(403, { error: 'Same-origin layout write required' });
        const value = validateLayout(await body(req)); const temporary = path + '.' + crypto.randomUUID() + '.tmp';
        await writeFile(temporary, JSON.stringify(value, null, 2)); await rename(temporary, path); return send(200, { saved: true });
      }
      return send(405, { error: 'Method refused' });
    }
    if (req.method !== 'GET') return send(405, { error: 'Read-only route' });
    if (url.pathname.startsWith('/tools/')) {
      const match = /^\/tools\/([a-z][a-z0-9-]{0,47})\/bundle\.js$/.exec(url.pathname);
      if (!match) return send(404, { error: 'Unknown tool asset' });
      const entry = (await catalog(toolDir)).tools.find(m => m.id === match[1]);
      if (!entry || url.searchParams.get('sha') !== entry.sha256) return send(409, { error: 'Tool changed; refresh catalog' });
      const bytes = await readFile(join(toolDir, entry.id, entry.entry));
      return send(200, bytes, 'text/javascript');
    }
    const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1);
    const root = join(repo, 'dist'), asset = resolve(root, relative);
    if (!asset.startsWith(root + sep)) return send(403, { error: 'Path refused' });
    return send(200, await readFile(asset), mime[extname(asset)] || 'application/octet-stream');
  } catch (e) { return send(e.code === 'ENOENT' ? 404 : 400, { error: e.code === 'ENOENT' ? 'File unavailable' : e.message }); }
});
server.listen(port, '127.0.0.1', () => console.log(`TradeDesk OFFLINE ${origin} PID ${process.pid}; no provider code`));
function stop() { server.close(() => process.exit(0)); }
process.on('SIGINT', stop); process.on('SIGTERM', stop);
