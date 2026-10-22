// Study modules installed at runtime (docs/TOOLS.md#studies): trusted tools of kind "study" are loaded and their studies
// registered (src/core/runtime-studies.mjs → chart types 'lib:rt.<tool>.<id>'). Read at start and again whenever the installed
// tools change (tools-live.ts); a removed or changed module's studies are unregistered first.
import { toolRuntime, type ToolManifest } from './tools-runtime';
import { onToolsChanged } from './tools-live';
import { loadStudyModule, unregisterTool, notifyRuntimeStudies } from '../core/runtime-studies.mjs';
import { syncRuntimeStudyTypes } from './chart/study-defs';

export type StudyModuleState = { tool: string; version: string; sha: string; state: 'registered' | 'refused' | 'failed'; ids: string[]; errors: string[] };
const modules = new Map<string, StudyModuleState>();
let chain: Promise<void> = Promise.resolve();
/** Read the catalog and bring the registered study modules in line with it. */
export function refreshStudyModules(): Promise<void> {
  const run = async () => {
    let list: ToolManifest[];
    try { list = (await toolRuntime.catalog()).tools.filter(m => m.kind === 'study'); } catch (e) { console.warn('[studies] catalog unavailable', e); return; }
    let changed = false;
    for (const [tool, st] of [...modules]) if (!list.some(m => m.id === tool && m.sha256 === st.sha)) { unregisterTool(tool); modules.delete(tool); changed = true; }
    for (const m of list) {
      if (modules.has(m.id)) continue;
      changed = true;
      if (m.trust === 'untrusted') { modules.set(m.id, { tool: m.id, version: m.version, sha: m.sha256, state: 'refused', ids: [], errors: ['study modules must be installed trusted (a study runs inside the chart)'] }); continue; }
      try { const r = loadStudyModule(m.id, m.version, await toolRuntime.load(m)); modules.set(m.id, { tool: m.id, version: m.version, sha: m.sha256, state: r.ids.length ? 'registered' : 'failed', ids: r.ids, errors: r.errors }); if (r.errors.length) console.warn('[studies] ' + m.id, r.errors); }
      catch (e) { modules.set(m.id, { tool: m.id, version: m.version, sha: m.sha256, state: 'failed', ids: [], errors: [(e as Error).message] }); }
    }
    if (changed) { syncRuntimeStudyTypes(); notifyRuntimeStudies(); }
  };
  const p = chain.then(run); chain = p.catch(() => {}); return p; // one refresh at a time, in order
}
let stop: (() => void) | null = null;
/** Start (desk start): load the modules and follow installed-tool changes. */
export function startStudyModules() { if (stop) return stop; void refreshStudyModules(); stop = onToolsChanged(() => void refreshStudyModules()); return stop; }
export function studyModulesReport() { return [...modules.values()].map(m => ({ ...m })); }
