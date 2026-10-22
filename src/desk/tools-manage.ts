// Manage tools (docs/TOOLS.md#store): install / update from a tool's built files, activate a kept version, roll back, remove.
// Every version stays in runtime/tool-store; the hub routes accept only same-origin desk requests. After a change every window
// of this desk picks it up (tools-live.ts).
import { h, dialog, toast } from './ui';
import { announceToolsChanged } from './tools-live';
import type { ToolCatalog } from './tools-runtime';

export const toolAdmin = {
  list: async (): Promise<any> => { const r = await fetch('/api/tools'); if (!r.ok) throw Error('HTTP ' + r.status); return r.json(); },
  post: async (action: string, body: any): Promise<any> => {
    const r = await fetch('/api/tools/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TradeDesk-Tools': '1' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(j.error || 'HTTP ' + r.status); return j;
  },
};
/** Read the two files of a built tool (manifest.json + bundle.js, chosen together or one by one). */
export async function readToolFiles(files: { name: string; text: () => Promise<string> }[]) {
  const man = files.find(f => /manifest\.json$/i.test(f.name)), bun = files.find(f => /\.js$/i.test(f.name));
  if (!man || !bun) throw Error('choose the tool\'s manifest.json and bundle.js');
  const manifest = await man.text(); let id: string;
  try { id = JSON.parse(manifest).id; } catch { throw Error('manifest.json is not JSON'); }
  return { id, manifest, bundle: await bun.text() };
}
export async function openToolManager(doc: Document, catalog: ToolCatalog | null) {
  const body = h('div', { class: 'tool-manager', doc });
  const files = h('input', { type: 'file', multiple: true, accept: '.json,.js', doc, 'aria-label': 'manifest.json and bundle.js' }) as HTMLInputElement;
  const trust = h('select', { doc, 'aria-label': 'Trust' }, h('option', { value: 'untrusted', doc }, 'Untrusted — always sandboxed (recommended)'), h('option', { value: 'trusted', doc }, 'Trusted — runs in the desk page')) as HTMLSelectElement;
  const list = h('div', { class: 'tool-manager-list', doc }, 'Reading installed tools…');
  const act = async (action: string, payload: any, done: string) => {
    try { const r = await toolAdmin.post(action, payload); announceToolsChanged(r.revision); toast(done, 'info', doc); await render(); }
    catch (e) { toast((e as Error).message, 'warn', doc); }
  };
  const install = h('button', { class: 'btn small primary', doc, onclick: async () => {
    try { const f = await readToolFiles([...(files.files || [])] as any); await act('install', { ...f, trust: trust.value }, 'Installed ' + f.id + ' (earlier versions kept)'); }
    catch (e) { toast((e as Error).message, 'warn', doc); }
  } }, 'Install / update');
  const render = async () => {
    let data: any; try { data = await toolAdmin.list(); } catch (e) { list.replaceChildren(h('p', { class: 'warn', doc }, 'Tool store unavailable: ' + (e as Error).message)); return; }
    const rejected = new Map((catalog?.rejected || []).map(r => [r.id, r.reason]));
    list.replaceChildren(...(data.tools.length ? data.tools : []).map((t: any) => h('fieldset', { class: 'tool-manager-tool', doc },
      h('legend', { doc }, t.id + (t.active ? ' — active ' + t.active + ' (' + (t.trust || 'trusted') + ')' : ' — not installed') + (rejected.has(t.id) ? ' — refused: ' + rejected.get(t.id) : '')),
      h('div', { doc }, h('button', { class: 'btn small outline', doc, disabled: !t.versions.length, onclick: () => void act('rollback', { id: t.id }, 'Rolled back ' + t.id) }, 'Roll back'), ' ',
        h('button', { class: 'btn small outline', doc, disabled: !t.active, onclick: () => void act('remove', { id: t.id }, 'Removed ' + t.id + ' (its versions are kept)') }, 'Remove')),
      h('ul', { doc }, ...t.versions.map((v: any) => h('li', { doc }, v.key + ' · ' + (v.trust || '?') + ' · ' + (v.how || '') + ' · kept ' + String(v.keptAt || '').slice(0, 16) + ' ',
        v.key === t.active ? h('b', { doc }, 'active') : h('button', { class: 'btn small outline', doc, onclick: () => void act('activate', { id: t.id, version: v.key }, 'Activated ' + t.id + ' ' + v.key) }, 'Activate')))))));
    if (!data.tools.length) list.append(h('p', { class: 'dim', doc }, 'No tools installed yet.'));
  };
  body.append(h('p', { class: 'dim', doc }, 'Install a built tool: choose its manifest.json and bundle.js. Every version is kept; nothing installed is deleted. Untrusted tools always run sandboxed; study modules must be trusted.'),
    h('div', { class: 'form-row', doc }, files, ' ', trust, ' ', install), list);
  void render();
  await dialog('Manage tools', body, [{ id: 'close', label: 'Close' }], doc);
}
