// Minimal PNG reader / writer for the acceptance screenshots (looks round 8 review: the TD Regime strip was judged on
// enlarged nearest-neighbour crops made by hand; the harness now writes them itself). Supports what Chrome's screenshots
// are: 8-bit, colour type 2 (RGB) or 6 (RGBA), not interlaced; anything else throws. No dependency: zlib only.
import { inflateSync, deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Decode a PNG buffer: { width, height, channels (3 | 4), data (Uint8Array, rows top to bottom, no filter bytes) }. */
export function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let pos = 8, width = 0, height = 0, channels = 0; const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      const depth = data[8], colour = data[9], interlace = data[12];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) throw new Error('unsupported PNG: depth ' + depth + ', colour type ' + colour + ', interlace ' + interlace);
      channels = colour === 6 ? 4 : 3;
    } else if (type === 'IDAT') { if (!width) throw new Error('PNG data before its header'); idat.push(data); }
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!width || !height || !channels) throw new Error('PNG without IHDR');
  const raw = inflateSync(Buffer.concat(idat)), stride = width * channels, out = new Uint8Array(stride * height);
  if (raw.length < (stride + 1) * height) throw new Error('PNG data short');
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride, up = y ? dst - stride : -1;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i], a = i >= channels ? out[dst + i - channels] : 0, b = up >= 0 ? out[up + i] : 0, c = up >= 0 && i >= channels ? out[up + i - channels] : 0;
      let v;
      if (filter === 0) v = x; else if (filter === 1) v = x + a; else if (filter === 2) v = x + b; else if (filter === 3) v = x + ((a + b) >> 1);
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      else throw new Error('PNG filter ' + filter);
      out[dst + i] = v & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
/** Encode { width, height, channels, data } as a PNG (8-bit, RGB or RGBA, filter 0 on every row). */
export function encodePng({ width, height, channels, data }) {
  if (channels !== 3 && channels !== 4) throw new Error('channels must be 3 or 4');
  const stride = width * channels; if (data.length !== stride * height) throw new Error('data size');
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (stride + 1)] = 0; raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1); }
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** The image enlarged by whole factors (nearest neighbour: every source pixel becomes an sx × sy block). */
export function enlarge({ width, height, channels, data }, sx, sy) {
  if (!(Number.isInteger(sx) && sx >= 1 && Number.isInteger(sy) && sy >= 1)) throw new Error('whole factors ≥ 1');
  const w = width * sx, h = height * sy, out = new Uint8Array(w * h * channels);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y / sy) * width * channels, dy = y * w * channels;
    for (let x = 0; x < w; x++) { const s = sy0 + Math.floor(x / sx) * channels, d = dy + x * channels; for (let c = 0; c < channels; c++) out[d + c] = data[s + c]; }
  }
  return { width: w, height: h, channels, data: out };
}
/** A PNG buffer enlarged sx × sy (nearest neighbour), as a PNG buffer. */
export function enlargePng(buf, sx, sy) { return encodePng(enlarge(decodePng(buf), sx, sy)); }
