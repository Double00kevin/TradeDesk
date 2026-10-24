// Replay checkpoints: exact copies of Market state at a replay time, so a backward seek (or a
// reopen after a restart) resumes from the nearest checkpoint instead of replaying from the
// start of the range.
//
// copyState() is a deep copy that keeps class prototypes, Map/Set/typed-array contents and
// shared references (an object reachable twice is copied once and stays shared, e.g. a signal
// held both in a list and in a by-id map). It refuses functions it was not told to leave out,
// and objects of classes that are not registered — so state a future change adds in a form the
// copy does not understand fails loudly in the tests instead of being silently lost.
//
// toPortable()/fromPortable() turn a copied state into a structure node:v8 serialize can store
// (class instances tagged by registered name) and back, for checkpoints kept on disk.

import { serialize, deserialize } from 'node:v8';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const CLASSES = new Map(); // name -> constructor
const NAMES = new Map();   // prototype -> name

/** Register a class whose instances may appear in checkpointed state. */
export function registerStateClass(cls, name = cls.name) {
  if (CLASSES.has(name) && CLASSES.get(name) !== cls) throw Error('Checkpoint class name already registered: ' + name);
  CLASSES.set(name, cls); NAMES.set(cls.prototype, name);
}

const PLAIN = new Set([Object.prototype, null]);
const TYPED = [Float64Array, Float32Array, Int32Array, Uint32Array, Int16Array, Uint16Array, Int8Array, Uint8Array, Uint8ClampedArray, BigInt64Array, BigUint64Array];

/**
 * Deep copy of `value`. Options, each called with (owner, key):
 * - omit → true leaves that property out (closures re-created when the state is restored);
 * - shareItems → true copies that array (or Map) but keeps its elements (values) by reference (for
 *   elements that are never changed once added, e.g. finished heat columns, a tape's print source fields);
 * - binaryLength → a number copies only that many leading elements of that typed array (unused
 *   capacity is not copied).
 * Returns { value, bytes }: bytes estimates the memory the copy holds (typed arrays exactly).
 */
export function copyState(value, { omit = () => false, shareItems = () => false, binaryLength = () => undefined } = {}) {
  const seen = new Map(); let bytes = 0;
  const copy = (v, path, owner, key) => {
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'function') throw Error('Checkpoint: unexpected function at ' + path);
      if (typeof v === 'symbol') throw Error('Checkpoint: unexpected symbol at ' + path);
      bytes += typeof v === 'string' ? 16 + 2 * v.length : 8;
      return v;
    }
    if (seen.has(v)) return seen.get(v);
    if (ArrayBuffer.isView(v)) {
      if (!TYPED.some(T => v instanceof T)) throw Error('Checkpoint: unsupported binary view at ' + path);
      const n = owner !== undefined ? binaryLength(owner, key) : undefined;
      const out = n === undefined ? v.slice() : v.slice(0, n); seen.set(v, out); bytes += out.byteLength + 64; return out;
    }
    if (v instanceof Map) {
      const out = new Map(); seen.set(v, out); bytes += 64;
      if (owner !== undefined && shareItems(owner, key)) { for (const [k, x] of v) { bytes += 40; out.set(k, x); } return out; } // entries never changed once set: kept by reference
      for (const [k, x] of v) { bytes += 40; out.set(copy(k, path + '<key>'), copy(x, path + '[' + String(k) + ']')); }
      return out;
    }
    if (v instanceof Set) {
      const out = new Set(); seen.set(v, out); bytes += 64;
      for (const x of v) { bytes += 24; out.add(copy(x, path + '<item>')); }
      return out;
    }
    if (Array.isArray(v)) {
      const out = new Array(v.length); seen.set(v, out); bytes += 32 + 8 * v.length;
      if (owner !== undefined && shareItems(owner, key)) { for (let i = 0; i < v.length; i++) out[i] = v[i]; return out; }
      for (let i = 0; i < v.length; i++) out[i] = copy(v[i], path + '[' + i + ']');
      return out;
    }
    const proto = Object.getPrototypeOf(v);
    if (!PLAIN.has(proto) && !NAMES.has(proto)) throw Error('Checkpoint: unregistered class ' + (proto?.constructor?.name || '?') + ' at ' + path);
    if (v instanceof Date || v instanceof RegExp || v instanceof Promise || v instanceof WeakMap || v instanceof WeakSet) throw Error('Checkpoint: unsupported object at ' + path);
    const out = Object.create(proto); seen.set(v, out); bytes += 48;
    for (const key of Object.keys(v)) {
      if (omit(v, key)) continue;
      bytes += 8; out[key] = copy(v[key], path + '.' + key, v, key);
    }
    return out;
  };
  const out = copy(value, '$');
  return { value: out, bytes };
}

const TAG = '\u0000class'; // marks a tagged class instance in the portable form
const PACK = '\u0000pack'; // marks a packed field in the portable form (registerFieldPacker)
const PACKERS = new Map(); // prototype -> Map(field -> { id, pack })
const UNPACKERS = new Map(); // id -> unpack

/**
 * Register a compact portable form for one field of a registered class (perf/replay-seek-budgets): `pack(value, owner)` returns
 * plain data (typed arrays, arrays of primitives) or undefined to keep the field's ordinary form; `unpack(data, owner)` (the
 * owner restored up to that field, in field order) gives the
 * value back. For fields with many small objects (heat columns, order maps), whose generic portable form and v8
 * (de)serialization took most of a full-day state's write and load time. Object identity inside a packed field is not kept
 * (its objects must not be referenced from anywhere else in the state).
 */
export function registerFieldPacker(cls, field, id, pack, unpack) {
  if (UNPACKERS.has(id) && UNPACKERS.get(id) !== unpack) throw Error('Checkpoint packer id already registered: ' + id);
  let fields = PACKERS.get(cls.prototype); if (!fields) PACKERS.set(cls.prototype, fields = new Map());
  fields.set(field, { id, pack }); UNPACKERS.set(id, unpack);
}

/**
 * Portable (v8-serializable) form of a copied state: class instances become tagged plain objects; registered fields are packed.
 * Options (as copyState's, for a state that is not a copy, e.g. a live market): omit(owner, key) leaves a property out;
 * binaryLength(owner, key) copies only that many leading elements of a typed array.
 */
export function toPortable(value, { omit = null, binaryLength = null, defer = null, seen = new Map(), part = null, pack = true } = {}) {
  const conv = v => {
    if (typeof v === 'function') throw Error('Checkpoint: unexpected function in a portable state');
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (seen.has(v)) { if (part && part.of.get(v) !== part.index) throw Error(SHARED); return seen.get(v); }
    if (part) part.of.set(v, part.index);
    if (v instanceof Map) { const out = new Map(); seen.set(v, out); for (const [k, x] of v) out.set(conv(k), conv(x)); return out; }
    if (v instanceof Set) { const out = new Set(); seen.set(v, out); for (const x of v) out.add(conv(x)); return out; }
    if (Array.isArray(v)) { const out = new Array(v.length); seen.set(v, out); for (let i = 0; i < v.length; i++) out[i] = conv(v[i]); return out; }
    const proto = Object.getPrototypeOf(v), name = NAMES.get(proto);
    const out = {}; seen.set(v, out);
    if (name) out[TAG] = name; else if (!PLAIN.has(proto)) throw Error('Checkpoint: unregistered class ' + proto?.constructor?.name);
    const packers = pack ? PACKERS.get(proto) : null; // pack: false gives the form written before packed fields (tests)
    for (const key of Object.keys(v)) {
      if (omit && omit(v, key)) continue;
      const x = v[key];
      if (binaryLength && ArrayBuffer.isView(x)) { const n = binaryLength(v, key); out[key] = n === undefined ? x : x.slice(0, n); continue; }
      const later = defer ? defer(v, key, x) : undefined;
      if (later !== undefined) { out[key] = later; continue; }
      const pk = packers?.get(key), data = pk && x != null ? pk.pack(x, v) : undefined;
      out[key] = data !== undefined ? { [PACK]: pk.id, data } : conv(x);
    }
    return out;
  };
  return conv(value);
}

/** Inverse of toPortable: tagged objects become instances of their registered classes again. */
export function fromPortable(value, { inPlace = false } = {}) {
  if (inPlace) return fromPortableInPlace(value);
  const seen = new Map();
  const conv = v => {
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (seen.has(v)) return seen.get(v);
    if (v instanceof Map) { const out = new Map(); seen.set(v, out); for (const [k, x] of v) out.set(conv(k), conv(x)); return out; }
    if (v instanceof Set) { const out = new Set(); seen.set(v, out); for (const x of v) out.add(conv(x)); return out; }
    if (Array.isArray(v)) { const out = new Array(v.length); seen.set(v, out); for (let i = 0; i < v.length; i++) out[i] = conv(v[i]); return out; }
    if (Object.hasOwn(v, PACK)) { const unpack = UNPACKERS.get(v[PACK]); if (!unpack) throw Error('Checkpoint: unknown packed field ' + v[PACK]); return unpack(v.data, null); }
    let proto = Object.prototype;
    if (Object.hasOwn(v, TAG)) { const cls = CLASSES.get(v[TAG]); if (!cls) throw Error('Checkpoint: unknown class ' + v[TAG]); proto = cls.prototype; }
    const out = Object.create(proto); seen.set(v, out);
    for (const key of Object.keys(v)) if (key !== TAG) out[key] = unpackIn(v[key], out) ?? conv(v[key]);
    return out;
  };
  return conv(value);
}

/** A packed field of a class instance being restored: unpack(data, owner) — the owner's earlier fields are restored already. */
function unpackIn(v, owner) {
  if (v === null || typeof v !== 'object' || !Object.hasOwn(v, PACK)) return undefined;
  const unpack = UNPACKERS.get(v[PACK]); if (!unpack) throw Error('Checkpoint: unknown packed field ' + v[PACK]);
  return unpack(v.data, owner);
}
/**
 * fromPortable for a portable value nothing else holds (just deserialized): plain objects, arrays, maps and sets are kept and
 * only their contents converted where needed (class instances made, packed fields unpacked) — about half the allocation of
 * a full-day market's decode (perf/replay-seek-budgets). Same result as fromPortable.
 */
function fromPortableInPlace(value) {
  const seen = new Map();
  const conv = v => {
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (seen.has(v)) return seen.get(v);
    if (v instanceof Map) {
      seen.set(v, v); let rebuild = false;
      for (const [k, x] of v) { if (conv(k) !== k) { rebuild = true; break; } const y = conv(x); if (y !== x) v.set(k, y); }
      if (rebuild) { const entries = [...v].map(([k, x]) => [conv(k), conv(x)]); v.clear(); for (const [k, x] of entries) v.set(k, x); }
      return v;
    }
    if (v instanceof Set) {
      seen.set(v, v); const items = [...v], conv2 = items.map(conv);
      if (conv2.some((x, i) => x !== items[i])) { v.clear(); for (const x of conv2) v.add(x); }
      return v;
    }
    if (Array.isArray(v)) { seen.set(v, v); for (let i = 0; i < v.length; i++) { const x = v[i]; if (x !== null && typeof x === 'object') { const y = conv(x); if (y !== x) v[i] = y; } } return v; }
    if (Object.hasOwn(v, PACK)) { const unpack = UNPACKERS.get(v[PACK]); if (!unpack) throw Error('Checkpoint: unknown packed field ' + v[PACK]); const out = unpack(v.data); seen.set(v, out); return out; }
    if (Object.hasOwn(v, TAG)) {
      const cls = CLASSES.get(v[TAG]); if (!cls) throw Error('Checkpoint: unknown class ' + v[TAG]);
      const out = Object.create(cls.prototype); seen.set(v, out);
      for (const key of Object.keys(v)) if (key !== TAG) out[key] = unpackIn(v[key], out) ?? conv(v[key]);
      return out;
    }
    seen.set(v, v);
    for (const key of Object.keys(v)) { const x = v[key]; if (x !== null && typeof x === 'object') { const y = conv(x); if (y !== x) v[key] = y; } }
    return v;
  };
  return conv(value);
}

// ---- compact forms for registerFieldPacker -------------------------------------------------------------------------
const isPrimitive = x => x === null || x === undefined || typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean';
const column = values => (values.every(x => typeof x === 'number') ? Float64Array.from(values) : values);
/**
 * A Map whose values are plain objects with the same keys in the same order and primitive values (e.g. resting orders):
 * { keys, fields, cols } (one column per field; all-number columns as Float64Array). Undefined when the map is not like that.
 */
export function packUniformMap(map) {
  if (!(map instanceof Map) || map.size < 64) return undefined;
  let fields = null; const keys = new Array(map.size), rows = new Array(map.size); let i = 0;
  for (const [k, v] of map) {
    if (!isPrimitive(k) || !v || typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype) return undefined;
    const ks = Object.keys(v);
    if (!fields) fields = ks; else if (ks.length !== fields.length || ks.some((x, j) => x !== fields[j])) return undefined;
    keys[i] = k; rows[i++] = v;
  }
  const cols = [];
  for (const f of fields) { const values = rows.map(r => r[f]); if (!values.every(isPrimitive)) return undefined; cols.push(column(values)); }
  return { keys, fields, cols };
}
export function unpackUniformMap({ keys, fields, cols }) {
  const map = new Map(), nf = fields.length;
  for (let i = 0; i < keys.length; i++) { const o = {}; for (let j = 0; j < nf; j++) o[fields[j]] = cols[j][i]; map.set(keys[i], o); }
  return map;
}

// ---- stored state bodies (keyframes, durable checkpoints, worker transfers; perf/replay-seek-budgets) -----------------
// A state is stored as compress(v8.serialize(toPortable(state))). zstd (level 1) where this Node has it — several times
// faster than gzip on a full day's state — else gzip level 1; the codec is recorded with the body. Compression and
// decompression run on the libuv threadpool, off the event loop.
const gzipAsync = promisify(zlib.gzip), gunzipAsync = promisify(zlib.gunzip);
const zstdAsync = typeof zlib.zstdCompress === 'function' ? promisify(zlib.zstdCompress) : null;
const unzstdAsync = typeof zlib.zstdDecompress === 'function' ? promisify(zlib.zstdDecompress) : null;
export const BODY_CODEC = zstdAsync ? 'zstd' : 'gzip';
/** Compress serialized bytes: { codec, body }. */
// Large output chunks: zlib's default 16 KiB means a callback (and a copy into the result) on the event loop per 16 KiB.
export const BIG_CHUNK = 1 << 22;
export async function compressBody(raw, codec = BODY_CODEC) {
  if (codec === 'zstd') return { codec, body: await zstdAsync(raw, { chunkSize: BIG_CHUNK, params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }) };
  return { codec: 'gzip', body: await gzipAsync(raw, { level: 1, chunkSize: BIG_CHUNK }) };
}
/** Decompress a body written by compressBody (throws for a codec this Node cannot read). */
export async function decompressBody(codec, body) {
  if (codec === 'zstd') { if (!unzstdAsync) throw Error('zstd not available in this Node'); return unzstdAsync(body, { chunkSize: BIG_CHUNK }); }
  if (codec === 'gzip') return gunzipAsync(body, { chunkSize: BIG_CHUNK });
  throw Error('unknown body codec ' + codec);
}
/** Portable form of a state, serialized (synchronous; the state is read once, so a live market is captured at one instant). */
export function encodeState(state, options = {}) { return serialize(toPortable(state, options)); }
/** A state from encodeState's or encodeSteps' bytes: fresh objects of the registered classes (no copy needed before use). */
export function decodeState(raw) { const steps = decodeSteps(raw); let r; do r = steps.next(); while (!r.done); return r.value; }

// A state encoded in parts (perf/replay-seek-budgets): the root object with the given top-level fields replaced by
// references, then each of those fields on its own, so encoding and decoding a full-day market can give the event loop a
// turn between parts (each part is one synchronous step). Bytes: 'TDP1', u32 count, u32 length per part, the parts.
// Parts never share objects (checked while encoding: a shared object makes encodeSteps fall back to one part).
const SHARED = 'Checkpoint: object shared between parts', PART = '\u0000part', PARTS_MAGIC = Buffer.from('TDP1');
/** Generator: yields between parts, returns the encoded bytes. The state must not change until it has returned. */
export function* encodeSteps(state, options = {}, partKeys = []) {
  const seen = new Map(), part = { of: new Map(), index: 0 }, deferred = [];
  const defer = (owner, key, x) => (owner === state && partKeys.includes(key) && x && typeof x === 'object' && !ArrayBuffer.isView(x) ? (deferred.push(x), { [PART]: deferred.length }) : undefined);
  try {
    const bufs = [serialize(toPortable(state, { ...options, defer, seen, part }))];
    for (const x of deferred) { yield; part.index++; bufs.push(serialize(toPortable(x, { ...options, seen, part }))); }
    const head = Buffer.alloc(8 + 4 * bufs.length); PARTS_MAGIC.copy(head, 0); head.writeUInt32LE(bufs.length, 4);
    bufs.forEach((b, i) => head.writeUInt32LE(b.length, 8 + 4 * i));
    return Buffer.concat([head, ...bufs]);
  } catch (e) { if (e?.message !== SHARED) throw e; return encodeState(state, options); }
}
/**
 * Generator: decodes only the root and the parts named in `keys` (top-level fields encoded as parts by encodeSteps); the
 * other parts are left out (null). Yields between steps. For a state encoded in one part the whole state is decoded.
 * (A book warm-up carrying a day keyframe's books over: book-warmup.mjs — the tape and heat series are not needed.)
 */
export function* decodeFields(raw, keys) {
  if (!Buffer.isBuffer(raw)) raw = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const opts = { inPlace: true };
  if (!(raw.length >= 8 && raw[0] === 0x54 && raw.subarray(0, 4).equals(PARTS_MAGIC))) return fromPortable(deserialize(raw), opts);
  const n = raw.readUInt32LE(4), bufs = []; let at = 8 + 4 * n;
  for (let i = 0; i < n; i++) { const len = raw.readUInt32LE(8 + 4 * i); bufs.push(raw.subarray(at, at + len)); at += len; }
  const root = fromPortable(deserialize(bufs[0]), opts);
  for (const k of Object.keys(root)) {
    const v = root[k]; if (!(v && typeof v === 'object' && Object.hasOwn(v, PART))) continue;
    if (keys.includes(k)) { yield; root[k] = fromPortable(deserialize(bufs[v[PART]]), opts); } else root[k] = null;
  }
  return root;
}
/** Generator: yields between parts, returns the decoded state (encodeState bytes decode in one step). */
export function* decodeSteps(raw) {
  if (!Buffer.isBuffer(raw)) raw = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength); // a Uint8Array (structured-cloned)
  const opts = { inPlace: true }; // freshly deserialized: converted where it is
  if (!(raw.length >= 8 && raw[0] === 0x54 && raw.subarray(0, 4).equals(PARTS_MAGIC))) return fromPortable(deserialize(raw), opts);
  const n = raw.readUInt32LE(4), bufs = []; let at = 8 + 4 * n;
  for (let i = 0; i < n; i++) { const len = raw.readUInt32LE(8 + 4 * i); bufs.push(raw.subarray(at, at + len)); at += len; }
  const root = fromPortable(deserialize(bufs[0]), opts), parts = [];
  for (let i = 1; i < n; i++) { yield; parts.push(fromPortable(deserialize(bufs[i]), opts)); }
  for (const k of Object.keys(root)) { const v = root[k]; if (v && typeof v === 'object' && Object.hasOwn(v, PART)) root[k] = parts[v[PART] - 1]; }
  return root;
}
