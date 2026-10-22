// How the desk reaches the tool catalog and tool bundles (replaced by tests). Shared by tool panels and study modules.
export type ToolSetting = { key: string; label: string; type: 'number' | 'boolean' | 'select'; default: any; min?: number; max?: number; options?: string[] };
export type ToolManifest = { id: string; title: string; version: string; apiVersion: number; entry: string; sha256: string; settings: ToolSetting[];
  kind?: 'panel' | 'study'; subscriptions?: string[]; sandbox?: boolean; background?: boolean; trust?: 'trusted' | 'untrusted'; sandboxed?: boolean; versionKey?: string | null };
export type ToolCatalog = { tools: ToolManifest[]; rejected: { id: string; reason: string }[]; hostApis?: number[] };
export const toolRuntime = {
  catalog: async (): Promise<ToolCatalog> => { const r = await fetch('/api/catalog'); if (!r.ok) throw Error('catalog unavailable (HTTP ' + r.status + ')'); return r.json(); },
  load: (m: ToolManifest): Promise<any> => import(/* @vite-ignore */ '/tools/' + m.id + '/bundle.js?sha=' + m.sha256),
  /** The bundle's text (for the sandbox frame; fetched same-origin, never run in the page). */
  code: async (m: ToolManifest): Promise<string> => { const r = await fetch('/tools/' + m.id + '/bundle.js?sha=' + m.sha256); if (!r.ok) throw Error('bundle unavailable (HTTP ' + r.status + ')'); return r.text(); },
  /** Delay between store changes and the tool's update (≤ 4 per second). */
  throttleMs: 250,
};
