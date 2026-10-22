// A minimal in-process DOM for running actual desk panel / chart code under node:test (no browser, no dependency).
// It records elements, classes, attributes, text and event listeners; canvases draw into no-op contexts; animation
// frames never fire unless a test runs them. Enough for the panel callbacks and command targets under test — it is
// not a renderer, and pixel or layout results are never inferred from it.

class FakeClassList {
  constructor(el) { this.el = el; }
  get set() { return new Set((this.el.className || '').split(/\s+/).filter(Boolean)); }
  add(...c) { const s = this.set; c.forEach(x => s.add(x)); this.el.className = [...s].join(' '); }
  remove(...c) { const s = this.set; c.forEach(x => s.delete(x)); this.el.className = [...s].join(' '); }
  toggle(c, on) { const has = this.set.has(c); if (on ?? !has) this.add(c); else this.remove(c); return on ?? !has; }
  contains(c) { return this.set.has(c); }
}

const noopCtx = () => new Proxy({}, { get: (t, k) => k === 'measureText' ? () => ({ width: 0 }) : k === 'canvas' ? undefined : k in t ? t[k] : () => {}, set: (t, k, v) => { t[k] = v; return true; } });

export class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase(); this.ownerDocument = doc; this.children = []; this.parentNode = null;
    this.className = ''; this.style = {}; this.dataset = {}; this.attributes = new Map(); this.listeners = new Map();
    this._text = ''; this.innerHTML = ''; this.value = ''; this.checked = false; this.tabIndex = -1; this.title = '';
    this.width = 300; this.height = 150; this.classList = new FakeClassList(this);
  }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  get options() { return this.children.filter(c => c.tagName === 'OPTION'); } // <select>
  set textContent(v) { this.children = []; this._text = String(v ?? ''); }
  setAttribute(k, v) { this.attributes.set(k, String(v)); if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = String(v); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  append(...nodes) { for (const n of nodes) { if (n == null) continue; const node = typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n; node.parentNode?.removeChild?.(node); node.parentNode = this; this.children.push(node); } }
  prepend(...nodes) { const old = this.children; this.children = []; this.append(...nodes); this.children.push(...old); }
  replaceChildren(...nodes) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; this.append(...nodes); }
  removeChild(n) { this.children = this.children.filter(c => c !== n); n.parentNode = null; }
  remove() { this.parentNode?.removeChild(this); }
  after(...nodes) { const p = this.parentNode; if (!p) return; const at = p.children.indexOf(this) + 1, list = nodes.filter(n => n != null).map(n => typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n); for (const n of list) { n.parentNode?.removeChild?.(n); n.parentNode = p; } p.children.splice(at, 0, ...list); }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
  removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) || []).filter(f => f !== fn)); }
  dispatchEvent(ev) { for (const fn of this.listeners.get(ev.type) || []) fn(ev); return true; }
  click() { this.dispatchEvent({ type: 'click', currentTarget: this, target: this, preventDefault() {}, clientX: 0 }); }
  focus() {} setPointerCapture() {} releasePointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.height, right: this.width, bottom: this.height }; }
  getContext() { return this._ctx ??= noopCtx(); }
  toBlob(cb) { cb(null); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.body; }
  /** Simple selectors only: ".a.b", "tag.a", "[data-x=y]", ".a[data-x=y]", descendant chains of those, and comma lists. */
  querySelectorAll(sel) { const out = []; const lists = sel.split(',').map(x => x.trim().split(/\s+/)); walk(this, el => { if (lists.some(parts => matchChain(el, parts, this))) out.push(el); }); return out; } // "a, b": either, in document order
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
class FakeText { constructor(t) { this._t = String(t); this.parentNode = null; this.children = []; } get textContent() { return this._t; } set textContent(v) { this._t = String(v); } remove() { this.parentNode?.removeChild(this); } }

function walk(root, fn) { for (const c of root.children || []) { if (c instanceof FakeElement) { fn(c); walk(c, fn); } } }
function matchOne(el, sel) {
  const m = sel.match(/^([a-z]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:=[^\]]*)?\])*)$/i); if (!m) throw Error('fake-dom: unsupported selector ' + sel);
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  for (const c of m[2].split('.').filter(Boolean)) if (!el.classList.contains(c)) return false;
  for (const a of m[3].match(/\[[^\]]+\]/g) || []) { const [k, v] = a.slice(1, -1).split('='); const got = el.getAttribute(k); if (got == null || (v != null && got !== v.replace(/^["']|["']$/g, ''))) return false; }
  return true;
}
function matchChain(el, parts, scope) {
  if (!matchOne(el, parts[parts.length - 1])) return false;
  let i = parts.length - 2, n = el.parentNode;
  while (i >= 0 && n && n !== scope.parentNode) { if (n instanceof FakeElement && matchOne(n, parts[i])) i--; n = n.parentNode; }
  return i < 0;
}

export function fakeWindow() {
  const frames = new Map(); let next = 1;
  const win = {
    closed: false, frames,
    requestAnimationFrame(fn) { const id = next++; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setInterval() { return 0; }, clearInterval() {}, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id),
    /** Run the pending animation frames once (each re-arms itself for the next call). */
    runFrames(now = 0) { const list = [...frames.entries()]; frames.clear(); for (const [, fn] of list) fn(now); },
  };
  const doc = {
    defaultView: win, documentElement: null, body: null,
    createElement: tag => new FakeElement(tag, doc), createElementNS: (_, tag) => new FakeElement(tag, doc), createTextNode: t => new FakeText(t),
    querySelector: sel => doc.body.querySelector(sel), querySelectorAll: sel => doc.body.querySelectorAll(sel),
  };
  doc.documentElement = new FakeElement('html', doc); doc.body = new FakeElement('body', doc); doc.documentElement.append(doc.body);
  win.document = doc;
  return { win, doc };
}

/** Install a fake window/document as the globals desk modules use (window, document, localStorage, CustomEvent). */
export function installFakeDom() {
  const { win, doc } = fakeWindow();
  const store = new Map();
  globalThis.window = win; globalThis.document = doc;
  globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  globalThis.CustomEvent ??= class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } };
  globalThis.HTMLElement ??= FakeElement;
  return { win, doc };
}
