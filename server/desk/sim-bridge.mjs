// Stand-in for TradeDesk.RithmicBridge.exe speaking the same stdio protocol, backed by
// the simulator. Used by tests to exercise the real process supervisor, pipes and
// line framing without the Rithmic SDK. Never used for live data.
//
//   node server/desk/sim-bridge.mjs --stdio [--rate=N] [--exit-after=ms:code]

import { createInterface } from 'node:readline';
import { Simulator } from './simulator.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--') && a.includes('=')).map(a => a.slice(2).split('=')));
if (!process.argv.includes('--stdio')) { console.error('usage: sim-bridge.mjs --stdio'); process.exit(2); }

const out = [];
let flushing = false;
const write = line => { out.push(JSON.stringify(line)); if (!flushing) { flushing = true; setImmediate(flush); } };
function flush() { flushing = false; if (out.length) process.stdout.write(out.join('\n') + '\n'); out.length = 0; }

const sim = new Simulator({ rate: Number(args.rate || 600), historyHours: Number(args.hours || 0.5) });
sim.onLine(write);
let started = false, lastBeat = Date.now();
const rl = createInterface({ input: process.stdin });
rl.on('line', text => {
  let m; try { m = JSON.parse(text); } catch { return; }
  if (!started) {
    if (m.v !== 2) { write(['S', 'stopped', 'request-version', null]); flush(); process.exit(2); }
    started = true; sim.start(); return;
  }
  if (m.op === 'hb') { lastBeat = Date.now(); return; }
  if (m.op === 'stop') { sim.stop(); flush(); process.exit(0); }
  sim.send(m);
});
rl.on('close', () => { sim.stop(); flush(); process.exit(0); });
setInterval(() => { if (started && Date.now() - lastBeat > 20000) { write(['S', 'stopped', 'server-heartbeat-lost', null]); flush(); process.exit(0); } }, 1000);
if (args['exit-after']) { const [ms, code] = args['exit-after'].split(':').map(Number); setTimeout(() => { write(['S', 'reconnecting', 'disconnect', 'market-data']); flush(); process.exit(code); }, ms); }
