// A minimal second asset adapter (docs/ADAPTERS.md), used by tests/desk-residuals-adapters.test.mjs: one scripted
// instrument XTST:WIDGET (tick 0.5, point value 10) whose trades carry no aggressor side, with best bid/ask and an
// optional price book. `breakage` makes a deliberately non-conforming variant for the conformance tests.

import { CAPS } from '../../src/core/capabilities.mjs';

export function makeConstantAdapter({ id = 'xconst', breakage = null, depth = false } = {}) {
  const capabilities = Object.fromEntries(CAPS.map(([k]) => [k, ['no', 'The scripted test source does not supply this.']]));
  capabilities.trades = ['yes', 'Scripted trades, one every 100 ms.'];
  capabilities.side = ['no', 'No aggressor side: every trade side is unknown.'];
  capabilities.quotes = ['yes', 'Scripted best bid/ask.'];
  capabilities.realtime = ['synthetic', 'Scripted test data.'];
  if (depth || breakage === 'delta-before-image') capabilities.depth = ['synthetic', 'Scripted five-level price book.'];
  return {
    api: 1, id, version: '0.1.0', label: 'Scripted test source', capabilities, exchanges: ['XTST'], example: { ex: 'XTST', sym: 'WIDGET' },
    latePrints: false, connectOnWatch: true,
    create: (options = {}) => new ConstantSource({ ...options, breakage, depth: capabilities.depth[0] !== 'no' }),
  };
}

class ConstantSource {
  constructor({ clock = () => Date.now() * 1000, breakage, depth }) {
    this.clock = clock; this.breakage = breakage; this.depth = depth; this.listeners = new Set(); this.subs = new Set(); this.timer = null; this.running = false; this.n = 0; this.next = 0;
  }
  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(line) { for (const fn of this.listeners) fn(line); }
  start() {
    if (this.running) return; this.running = true;
    this.emit(['S', 'connecting', 'manual-start', 'scripted']); this.emit(['S', 'connected', 'login-complete', 'scripted']);
    this.next = this.clock();
    this.timer = setInterval(() => this.pump(this.clock()), 50);
  }
  stop() { clearInterval(this.timer); this.timer = null; if (!this.running) return; this.running = false; this.subs.clear(); this.emit(['S', 'stopped', 'operator-stop', 'cleanup-returned']); }
  price(i) { return 100 + 0.5 * (i % 7); }
  send(c) {
    if (!this.running) return false;
    const ack = (ok, e = '') => this.emit(['ACK', c.id || 0, c.op, ok, e]), key = c.ex + ':' + c.sym, now = this.clock();
    if (c.op === 'sub') {
      if (key !== 'XTST:WIDGET') { ack(false, 'unknown instrument'); return; }
      ack(true); this.subs.add(key);
      if (this.breakage === 'delta-before-image') { this.emit(['Q', key, 'B', 99.5, 4, 1, 0, 'S', 'U', now]); }
      this.emit(['REF', c.id, 0, ['XTST', 'WIDGET', 'Scripted widget', 'WIDGET', 'Future', '', '', 'USD', 10, '', '', null, 'true', 'XTST', 'WIDGET', 1, 1, '', '', null, null, null]]);
      if (this.breakage !== 'no-tick') this.emit(['INC', c.id, key, 0, [[null, 'None', null, 'None', 0.5, 1]]]);
      if (this.depth || this.breakage === 'undeclared-depth') this.emit(['QI', key, 0, now, [[99.5, 5, 1, 0], [99, 7, 2, 0]], [[100, 6, 1, 0], [100.5, 3, 1, 0]]]);
      this.emit(['BB', key, 'B', 99.5, 5, 1, 0, now, 'I']); this.emit(['BB', key, 'A', 100, 6, 1, 0, now, 'I']);
      return;
    }
    if (c.op === 'unsub') { this.subs.delete(key); ack(true); return; }
    ack(false, 'unsupported-in-scripted-source');
  }
  pump(until = this.clock()) {
    if (!this.running) return;
    while (this.next + 100e3 <= until) {
      this.next += 100e3; const t = Math.floor(this.next);
      for (const key of this.subs) {
        const i = this.n++, back = this.breakage === 'out-of-order' && i === 3 ? -150e3 : 0;
        const side = this.breakage === 'side-unknown' ? 'B' : '';
        this.emit(['T', key, 'U', t + back, this.price(i), 1 + (i % 3), side, '', '', '', t + back + 200, 0, 0, 0]);
        this.emit(['BB', key, 'B', this.price(i) - 0.5, 5, 1, 0, t, 'U']);
        if (this.depth || this.breakage === 'undeclared-depth') this.emit(['Q', key, 'B', this.price(i) - 0.5, 5 + (i % 2), 1, 0, 'S', 'U', t]);
      }
    }
  }
}
