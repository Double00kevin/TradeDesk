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

/** Portable (v8-serializable) form of a copied state: class instances become tagged plain objects. */
export function toPortable(value) {
  const seen = new Map();
  const conv = v => {
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (seen.has(v)) return seen.get(v);
    if (v instanceof Map) { const out = new Map(); seen.set(v, out); for (const [k, x] of v) out.set(conv(k), conv(x)); return out; }
    if (v instanceof Set) { const out = new Set(); seen.set(v, out); for (const x of v) out.add(conv(x)); return out; }
    if (Array.isArray(v)) { const out = new Array(v.length); seen.set(v, out); for (let i = 0; i < v.length; i++) out[i] = conv(v[i]); return out; }
    const proto = Object.getPrototypeOf(v), name = NAMES.get(proto);
    const out = {}; seen.set(v, out);
    if (name) out[TAG] = name; else if (!PLAIN.has(proto)) throw Error('Checkpoint: unregistered class ' + proto?.constructor?.name);
    for (const key of Object.keys(v)) out[key] = conv(v[key]);
    return out;
  };
  return conv(value);
}

/** Inverse of toPortable: tagged objects become instances of their registered classes again. */
export function fromPortable(value) {
  const seen = new Map();
  const conv = v => {
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v;
    if (seen.has(v)) return seen.get(v);
    if (v instanceof Map) { const out = new Map(); seen.set(v, out); for (const [k, x] of v) out.set(conv(k), conv(x)); return out; }
    if (v instanceof Set) { const out = new Set(); seen.set(v, out); for (const x of v) out.add(conv(x)); return out; }
    if (Array.isArray(v)) { const out = new Array(v.length); seen.set(v, out); for (let i = 0; i < v.length; i++) out[i] = conv(v[i]); return out; }
    let proto = Object.prototype;
    if (Object.hasOwn(v, TAG)) { const cls = CLASSES.get(v[TAG]); if (!cls) throw Error('Checkpoint: unknown class ' + v[TAG]); proto = cls.prototype; }
    const out = Object.create(proto); seen.set(v, out);
    for (const key of Object.keys(v)) if (key !== TAG) out[key] = conv(v[key]);
    return out;
  };
  return conv(value);
}
