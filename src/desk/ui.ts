// Small DOM toolkit: element builder, inline SVG icons, dropdown menus, modal dialogs,
// toasts and settings forms. Every builder takes the target document so panels that
// moved into a pop-out window keep creating nodes in the right document.

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const doc: Document = props.doc || document;
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'doc' || v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c != null && c !== false) el.append(typeof c === 'string' ? doc.createTextNode(c) : c);
  return el;
}

const svg = (path: string, extra = '') => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${path}</svg>`;
export const ICONS: Record<string, string> = {
  menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  cursor: svg('<path d="M5 3l14 8-6 2-2 6z"/>'),
  cross: svg('<path d="M12 3v18M3 12h18"/>'),
  hline: svg('<path d="M3 12h18"/><circle cx="7" cy="12" r="1.5" fill="currentColor"/>'),
  hray: svg('<path d="M7 12h14"/><circle cx="7" cy="12" r="2" fill="currentColor"/>'),
  vline: svg('<path d="M12 3v18"/>'),
  trend: svg('<path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.6" fill="currentColor"/><circle cx="20" cy="5" r="1.6" fill="currentColor"/>'),
  ray: svg('<path d="M4 18l17-11"/><circle cx="4" cy="18" r="1.6" fill="currentColor"/>'),
  rect: svg('<rect x="4" y="6" width="16" height="12" rx="1"/>'),
  fib: svg('<path d="M3 5h18M3 9h18M3 13h18M3 19h18"/>'),
  text: svg('<path d="M5 6h14M12 6v13"/>'),
  measure: svg('<path d="M4 20L20 4M8 20l-4-4M20 8l-4-4M10 14l2 2M14 10l2 2"/>'),
  vprange: svg('<path d="M4 4v16M4 7h9M4 11h14M4 15h7M4 19h4"/>'),
  channel: svg('<path d="M3 15L17 5M7 19L21 9"/>'),
  fibext: svg('<path d="M3 20l6-12 4 6M13 4h8M13 9h8M13 14h8"/>'),
  fan: svg('<path d="M4 20L20 4M4 20l16-6M4 20l16-11M4 20l10 0"/>'),
  rr: svg('<path d="M4 6h16M4 12h16M4 18h16M6 6v12"/>'),
  zoom: svg('<circle cx="10" cy="10" r="6"/><path d="M15 15l5 5M7 10h6M10 7v6"/>'),
  avwap: svg('<path d="M5 20V4M5 14c4-6 8 2 14-6"/><circle cx="5" cy="14" r="2"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
  camera: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  link: svg('<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>'),
  play: svg('<path d="M7 5l12 7-12 7z" fill="currentColor"/>'),
  pause: svg('<path d="M7 5h3v14H7zM14 5h3v14h-3z" fill="currentColor"/>'),
  search: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  popout: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  latest: svg('<path d="M5 12h12M13 6l6 6-6 6"/><path d="M21 4v16"/>'),
  heat: svg('<path d="M12 3c3 4 6 6 6 10a6 6 0 01-12 0c0-3 2-5 3-7 1 2 1 3 3 4 0-3-1-5 0-7z"/>'),
  bubble: svg('<circle cx="8" cy="15" r="4"/><circle cx="16" cy="8" r="3"/><circle cx="17" cy="17" r="2"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="1"/><path d="M8 11V8a4 4 0 018 0v3"/>'),
  eye: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
};
export function icon(name: string, title = '', doc: Document = document) { return h('span', { class: 'icon', html: ICONS[name] || '', title, doc }); }

/** Dropdown menu anchored to an element. Items: {label, action, checked?, disabled?, separator?, submenu?} */
export type MenuItem = { label?: string; action?: () => void; checked?: boolean; disabled?: boolean; separator?: boolean; hint?: string; submenu?: MenuItem[] };
let openMenu: HTMLElement | null = null;
export function closeMenus() { openMenu?.remove(); openMenu = null; }
export function menu(anchor: HTMLElement | { x: number; y: number; doc?: Document }, items: MenuItem[]) {
  closeMenus();
  const doc = anchor instanceof HTMLElement ? anchor.ownerDocument : anchor.doc || document;
  const list = h('div', { class: 'menu', doc });
  const build = (target: HTMLElement, entries: MenuItem[]) => {
    for (const item of entries) {
      if (item.separator) { target.append(h('div', { class: 'menu-sep', doc })); continue; }
      const row = h('div', { class: 'menu-item' + (item.disabled ? ' disabled' : '') + (item.submenu ? ' has-sub' : ''), doc },
        h('span', { class: 'menu-check', doc }, item.checked ? '✓' : ''), h('span', { class: 'menu-label', doc }, item.label || ''), h('span', { class: 'menu-hint', doc }, item.hint || (item.submenu ? '›' : '')));
      if (item.submenu) { const sub = h('div', { class: 'menu submenu', doc }); build(sub, item.submenu); row.append(sub); }
      else if (!item.disabled) row.addEventListener('click', e => { e.stopPropagation(); closeMenus(); item.action?.(); });
      target.append(row);
    }
  };
  build(list, items);
  doc.body.append(list);
  const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, bottom: anchor.y } as DOMRect;
  const win = doc.defaultView || window;
  list.style.left = Math.min(r.left, win.innerWidth - list.offsetWidth - 4) + 'px';
  list.style.top = Math.min(r.bottom + 2, win.innerHeight - list.offsetHeight - 4) + 'px';
  openMenu = list;
  setTimeout(() => doc.addEventListener('pointerdown', function away(e) { if (!list.contains(e.target as Node)) { closeMenus(); doc.removeEventListener('pointerdown', away); } }), 0);
  return list;
}

/** Modal dialog with title, body and footer buttons. Resolves with the clicked button id. */
export function dialog(title: string, body: HTMLElement, buttons: { id: string; label: string; kind?: 'primary' | 'outline' | 'warn' }[] = [{ id: 'close', label: 'Close' }], doc: Document = document): Promise<string> {
  return new Promise(resolve => {
    const shade = h('div', { class: 'modal-shade', doc });
    const footer = h('div', { class: 'modal-footer', doc });
    const box = h('div', { class: 'modal', doc }, h('div', { class: 'modal-title', doc }, h('span', { doc }, title), h('button', { class: 'icon-button', html: ICONS.close, title: 'Close', onclick: () => done('close'), doc })), h('div', { class: 'modal-body', doc }, body), footer);
    for (const b of buttons) footer.append(h('button', { class: 'btn ' + (b.kind || ''), onclick: () => done(b.id), doc }, b.label));
    const done = (id: string) => { shade.remove(); doc.removeEventListener('keydown', esc); resolve(id); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') done('close'); };
    doc.addEventListener('keydown', esc);
    shade.append(box); doc.body.append(shade);
    (box.querySelector('input,select,button.primary') as HTMLElement | null)?.focus();
  });
}

export function toast(text: string, kind: 'info' | 'warn' | 'error' = 'info', doc: Document = document) {
  let host = doc.querySelector('.toasts') as HTMLElement | null;
  if (!host) { host = h('div', { class: 'toasts', doc }); doc.body.append(host); }
  const t = h('div', { class: 'toast ' + kind, doc }, text); host.append(t);
  setTimeout(() => t.classList.add('fade'), 4500); setTimeout(() => t.remove(), 5200);
}

/** Settings form: fields described declaratively; returns element + getter. */
/** optional (numbers): a blank input reads as null ("not set"), instead of 0. */
export type Field = { key: string; label: string; type: 'number' | 'text' | 'toggle' | 'select' | 'color'; options?: [string, string][]; min?: number; max?: number; step?: number; hint?: string; optional?: boolean };
export function form(fields: Field[], values: Record<string, any>, doc: Document = document) {
  const el = h('div', { class: 'form', doc }); const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
  for (const f of fields) {
    let input: HTMLInputElement | HTMLSelectElement;
    if (f.type === 'select') { input = h('select', { doc }); for (const [v, l] of f.options || []) input.append(h('option', { value: v, doc }, l)); input.value = String(values[f.key] ?? ''); }
    else if (f.type === 'toggle') { input = h('input', { type: 'checkbox', class: 'toggle', doc }); (input as HTMLInputElement).checked = Boolean(values[f.key]); }
    else input = h('input', { type: f.type === 'number' ? 'number' : f.type === 'color' ? 'color' : 'text', value: String(values[f.key] ?? ''), min: f.min, max: f.max, step: f.step ?? (f.type === 'number' ? 'any' : undefined), doc });
    inputs.set(f.key, input);
    el.append(h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, f.label), input, f.hint ? h('span', { class: 'form-hint', doc }, f.hint) : null));
  }
  const get = () => { const out: Record<string, any> = {}; for (const f of fields) { const i = inputs.get(f.key)!; out[f.key] = f.type === 'toggle' ? (i as HTMLInputElement).checked : f.type === 'number' ? (f.optional && String(i.value).trim() === '' ? null : Number(i.value)) : i.value; } return out; };
  return { el, get };
}
