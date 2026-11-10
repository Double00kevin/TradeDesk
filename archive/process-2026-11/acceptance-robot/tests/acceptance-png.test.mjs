// scripts/acceptance/lib/png.mjs: the PNG reader / writer the looks harness uses to enlarge the TD Regime strip (round 8).
// Expected values are worked by hand (the PNG filter arithmetic below is written out in the comments).
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { decodePng, encodePng, enlarge, enlargePng, crc32 } from '../scripts/acceptance/lib/png.mjs';

test('crc32 of the standard check string', () => {
  assert.equal(crc32(Buffer.from('123456789', 'latin1')), 0xcbf43926);
});

test('encode then decode gives the pixels back (RGBA 3 × 2 and RGB 2 × 2)', () => {
  const rgba = { width: 3, height: 2, channels: 4, data: Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 0, 10, 11, 12, 128, 13, 14, 15, 1, 16, 17, 18, 2]) };
  const back = decodePng(encodePng(rgba));
  assert.deepEqual([back.width, back.height, back.channels], [3, 2, 4]); assert.deepEqual(Array.from(back.data), Array.from(rgba.data));
  const rgb = { width: 2, height: 2, channels: 3, data: Uint8Array.from([200, 100, 0, 0, 0, 255, 9, 9, 9, 1, 2, 3]) };
  const b2 = decodePng(encodePng(rgb)); assert.deepEqual([b2.channels, Array.from(b2.data)], [3, Array.from(rgb.data)]);
});

/** A PNG built by hand: 2 × 4 RGB with one row per filter type 1–4, so the unfilter arithmetic is checked, not the writer's filter 0. */
function filteredPng() {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(4, 4); ihdr[8] = 8; ihdr[9] = 2;
  // Row 0, Sub (1): bytes 10 20 30 | 5 5 5 → px0 (10,20,30), px1 = raw + left = (15,25,35).
  // Row 1, Up (2): 1 1 1 | 2 2 2 → px0 = raw + up = (11,21,31), px1 = (17,27,37).
  // Row 2, Average (3): 1 2 3 | 4 5 6 → px0 = raw + floor((0 + up)/2) = 1+5, 2+10, 3+15 = (6,12,18); px1 = raw + floor((left + up)/2) = 4+floor((6+17)/2)=4+11, 5+floor((12+27)/2)=5+19, 6+floor((18+37)/2)=6+27 → (15,24,33).
  // Row 3, Paeth (4): 1 1 1 | 1 1 1 → px0: a=0, b=up=(6,12,18), c=0 → p=b, pa=b, pb=0, pc=b → b → (7,13,19);
  //   px1: a=(7,13,19), b=(15,24,33), c=(6,12,18) → p=a+b−c=(16,25,34), pa=(9,12,15), pb=(1,1,1), pc=(10,13,16) → b → (16,25,34).
  const raw = Buffer.from([1, 10, 20, 30, 5, 5, 5, 2, 1, 1, 1, 2, 2, 2, 3, 1, 2, 3, 4, 5, 6, 4, 1, 1, 1, 1, 1, 1]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('the four PNG filters are undone as the specification says', () => {
  const img = decodePng(filteredPng());
  assert.deepEqual([img.width, img.height, img.channels], [2, 4, 3]);
  assert.deepEqual(Array.from(img.data), [10, 20, 30, 15, 25, 35, 11, 21, 31, 17, 27, 37, 6, 12, 18, 15, 24, 33, 7, 13, 19, 16, 25, 34]);
});

test('enlarge: every source pixel becomes an sx × sy block (2 × 1 image, 3 × 2 factors)', () => {
  const img = { width: 2, height: 1, channels: 3, data: Uint8Array.from([1, 2, 3, 9, 8, 7]) };
  const big = enlarge(img, 3, 2);
  assert.deepEqual([big.width, big.height], [6, 2]);
  const row = [1, 2, 3, 1, 2, 3, 1, 2, 3, 9, 8, 7, 9, 8, 7, 9, 8, 7];
  assert.deepEqual(Array.from(big.data), [...row, ...row]);
  // Through the PNG form: the same pixels.
  const viaPng = decodePng(enlargePng(encodePng(img), 3, 2));
  assert.deepEqual([viaPng.width, viaPng.height, Array.from(viaPng.data)], [6, 2, [...row, ...row]]);
  assert.throws(() => enlarge(img, 1.5, 1), /whole factors/);
});

test('unsupported PNGs are refused, not guessed', () => {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 16; ihdr[9] = 6;
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0); const td = Buffer.concat([Buffer.from('IHDR', 'latin1'), ihdr]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  assert.throws(() => decodePng(Buffer.concat([sig, len, td, crc])), /unsupported PNG: depth 16/);
  assert.throws(() => decodePng(Buffer.from('not a png')), /not a PNG/);
  // IDAT before IHDR (the specification requires IHDR first).
  const idat = Buffer.alloc(4); idat.writeUInt32BE(1, 0); const tdd = Buffer.concat([Buffer.from('IDAT', 'latin1'), Buffer.from([0])]); const crcd = Buffer.alloc(4); crcd.writeUInt32BE(crc32(tdd), 0);
  assert.throws(() => decodePng(Buffer.concat([sig, idat, tdd, crcd])), /data before its header/);
});
