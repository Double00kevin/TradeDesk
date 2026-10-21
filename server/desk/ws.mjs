// Minimal RFC 6455 WebSocket server and client for loopback use (no dependency). Supports
// text/binary frames, fragmentation, ping/pong and close. Server side: outbound frames are
// unmasked and inbound frames must be masked; client side: the reverse.

import { createHash, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export class WebSocketConnection {
  constructor(socket, { client = false } = {}) {
    this.client = client; this.socket = socket; this.open = true; this.buffer = Buffer.alloc(0); this.fragments = [];
    this.onmessage = null; this.onclose = null;
    socket.setNoDelay(true);
    socket.on('data', chunk => this.receive(chunk));
    socket.on('close', () => this.closed());
    socket.on('error', () => this.closed());
  }
  get bufferedAmount() { return this.socket.writableLength; }
  send(text) {
    if (!this.open) return false;
    this.frame(0x1, Buffer.from(text, 'utf8'));
    return true;
  }
  /** One text message given as UTF-8 pieces in order (a large snapshot, built in pieces), written without joining them. */
  sendParts(parts) {
    if (!this.open) return false;
    let length = 0; for (const p of parts) length += p.length;
    if (this.client) { this.frame(0x1, Buffer.concat(parts, length)); return true; }
    this.socket.cork(); this.socket.write(header(0x1, length)); for (const p of parts) this.socket.write(p); this.socket.uncork();
    return true;
  }
  frame(opcode, payload) {
    if (!this.client) { this.socket.write(Buffer.concat([header(opcode, payload.length), payload])); return; }
    const h = header(opcode, payload.length), mask = randomBytes(4), body = Buffer.from(payload);
    h[1] |= 0x80; for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
    this.socket.write(Buffer.concat([h, mask, body]));
  }
  close(code = 1000) {
    if (!this.open) return;
    const body = Buffer.alloc(2); body.writeUInt16BE(code);
    try { this.frame(0x8, body); this.socket.end(); } catch { /* socket gone */ }
    this.closed();
  }
  closed() { if (!this.open) return; this.open = false; this.onclose?.(); }
  receive(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0], b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0, opcode = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let length = b1 & 0x7f, offset = 2;
      if (length === 126) { if (this.buffer.length < 4) return; length = this.buffer.readUInt16BE(2); offset = 4; }
      else if (length === 127) { if (this.buffer.length < 10) return; const big = this.buffer.readBigUInt64BE(2); if (big > 16n * 1024n * 1024n) return this.close(1009); length = Number(big); offset = 10; }
      if (masked === this.client) return this.close(1002); // servers never mask; clients always do
      const maskLength = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLength + length) return;
      const data = Buffer.from(this.buffer.subarray(offset + maskLength, offset + maskLength + length));
      if (masked) { const mask = this.buffer.subarray(offset, offset + 4); for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3]; }
      this.buffer = this.buffer.subarray(offset + maskLength + length);
      if (opcode === 0x8) { this.close(); return; }
      if (opcode === 0x9) { this.frame(0xA, data); continue; }
      if (opcode === 0xA) continue;
      if (opcode === 0x0 || opcode === 0x1 || opcode === 0x2) {
        this.fragments.push(data);
        if (this.fragments.reduce((n, f) => n + f.length, 0) > 4 * 1024 * 1024) return this.close(1009);
        if (fin) { const message = Buffer.concat(this.fragments).toString('utf8'); this.fragments = []; this.onmessage?.(message); }
      }
    }
  }
}

function header(opcode, length) {
  if (length < 126) return Buffer.from([0x80 | opcode, length]);
  if (length < 65536) { const h = Buffer.alloc(4); h[0] = 0x80 | opcode; h[1] = 126; h.writeUInt16BE(length, 2); return h; }
  const h = Buffer.alloc(10); h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(length), 2); return h;
}

/** Complete the HTTP upgrade handshake. Returns the connection or null when refused. */
export function acceptUpgrade(req, socket, { origin }) {
  const key = req.headers['sec-websocket-key'];
  if (req.headers.upgrade?.toLowerCase() !== 'websocket' || !key || (req.headers.origin && req.headers.origin !== origin)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return null;
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  return new WebSocketConnection(socket);
}

/** Connect to a loopback ws:// URL (no Origin header: a native client). Resolves with the connection. */
export function connectWebSocket(url, { timeoutMs = 5000 } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return Promise.reject(Error('Only loopback ws:// URLs are allowed'));
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const req = httpRequest({ host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || 80, path: u.pathname + u.search, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key } });
    const timer = setTimeout(() => { req.destroy(); reject(Error('WebSocket connect timeout')); }, timeoutMs);
    req.on('upgrade', (res, socket, head) => {
      clearTimeout(timer);
      if (res.headers['sec-websocket-accept'] !== createHash('sha1').update(key + GUID).digest('base64')) { socket.destroy(); reject(Error('Bad WebSocket handshake')); return; }
      const ws = new WebSocketConnection(socket, { client: true });
      resolve(ws);
      if (head?.length) setImmediate(() => ws.receive(head)); // after the caller attached onmessage
    });
    req.on('response', res => { clearTimeout(timer); res.resume(); reject(Error('WebSocket refused: HTTP ' + res.statusCode)); });
    req.on('error', e => { clearTimeout(timer); reject(e); });
    req.end();
  });
}
