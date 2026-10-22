import type { Catalog, Layout, Manifest, ToolInstance, ToolModule } from './contracts';
import type { Replay } from './replay';
type Mounted = { destroy(): void; sha: string };
export class ToolHost {
  private mounted = new Map<string, Mounted>();
  private generation = 0;
  private dead = false; private refreshGeneration = 0;
  private subscriptions = 0;
  catalog: Catalog = { tools: [], rejected: [] };
  constructor(private area: HTMLElement, private replay: Replay, private layout: Layout, private save: () => void) {}
  async refresh() {
    const request = ++this.refreshGeneration;
    const response = await fetch('/api/catalog'); if (!response.ok) throw Error('Catalog unavailable');
    const catalog = await response.json(); if(this.dead || request !== this.refreshGeneration)return;
    // This earlier workspace host serves tool API 1 panels only, in its page: API 2 tools, study modules and untrusted tools
    // (docs/TOOLS.md) are left to the desk's tool panel and shown here as incompatible.
    this.catalog = { ...catalog, tools: (catalog.tools || []).filter((m: any) => (m.apiVersion ?? 1) === 1 && (m.kind ?? 'panel') === 'panel' && m.trust !== 'untrusted') }; await this.render();
  }
  async add(id: string) {
    const manifest = this.catalog.tools.find(m => m.id === id); if (!manifest) return;
    if (this.layout.tools.length >= 12) throw Error('Maximum 12 tools');
    this.layout.tools.push({ instance: crypto.randomUUID(), type: id, settings: Object.fromEntries(manifest.settings.map(s => [s.key, s.default])) });
    this.save(); await this.render();
  }
  private clear() { for (const item of this.mounted.values()) item.destroy(); this.mounted.clear(); this.area.replaceChildren(); }
  async render() {
    if(this.dead)return;
    const generation = ++this.generation; this.clear();
    if (!this.layout.tools.length) {
      const empty = document.createElement('p'); empty.className = 'empty-tools'; empty.textContent = 'Add a local tool to this workspace. Tools share the replay cursor.'; this.area.append(empty);
    }
    for (const saved of this.layout.tools) {
      if (generation !== this.generation) return;
      const manifest = this.catalog.tools.find(m => m.id === saved.type);
      const card = document.createElement('section'); card.className = 'tool'; card.dataset.instance = saved.instance;
      const header = document.createElement('header'); const title = document.createElement('h3'); title.textContent = manifest ? `${manifest.title} · ${manifest.version}` : `${saved.type} · unavailable`;
      const remove = document.createElement('button'); remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${saved.type}`);
      remove.onclick = () => { this.layout.tools = this.layout.tools.filter(t => t.instance !== saved.instance); this.save(); void this.render(); };
      header.append(title, remove); card.append(header);
      if (manifest) this.settings(card, saved, manifest);
      const content = document.createElement('div'); content.className = 'tool-content'; card.append(content); this.area.append(card);
      if (!manifest) { content.textContent = 'Tool is missing or incompatible. Saved settings are retained. Restore it and refresh the catalog.'; continue; }
      const controller = new AbortController(); const cleanups = new Set<() => void>(); let instance: ToolInstance | undefined; let destroyed = false;
      const destroy = () => {
        if (destroyed) return; destroyed = true; controller.abort();
        for (const cleanup of [...cleanups]) cleanup();
        try { instance?.destroy(); } catch (e) { console.error('Tool cleanup failed', e); }
      };
      const fail = (error: unknown) => { if (destroyed) return; destroy(); content.textContent = `Tool failed: ${error instanceof Error ? error.message : String(error)}. Remove it or refresh the catalog.`; content.classList.add('tool-error'); };
      this.mounted.set(saved.instance, { destroy, sha: manifest.sha256 });
      try {
        const module = await import(/* @vite-ignore */ `/tools/${manifest.id}/bundle.js?sha=${manifest.sha256}`) as ToolModule;
        if (generation !== this.generation || destroyed) { destroy(); continue; }
        const track = <T,>(start: (safe: (value: T) => void) => () => void, callback: (value: T) => void) => {
          if (destroyed) return () => {};
          this.subscriptions++;
          const off = start(value => { if (!destroyed) { try { callback(value); } catch (e) { queueMicrotask(() => fail(e)); } } });
          let removed = false;
          const cleanup = () => { if (removed) return; removed = true; off(); cleanups.delete(cleanup); this.subscriptions--; };
          cleanups.add(cleanup); return cleanup;
        };
        instance = module.mount({ element: content, settings: { ...saved.settings }, getState: () => this.replay.state, signal: controller.signal,
          subscribe: callback => track(safe => this.replay.subscribe(safe), callback),
          subscribeEvents: callback => track(safe => this.replay.subscribeEvents(safe), callback) });
        if (!instance || typeof instance.destroy !== 'function') throw Error('Tool must implement destroy()');
        if (destroyed) instance.destroy();
      } catch (e) { fail(e); }
    }
  }
  private settings(card: HTMLElement, saved: Layout['tools'][number], manifest: Manifest) {
    const controls = document.createElement('div'); controls.className = 'tool-settings';
    for (const spec of manifest.settings) {
      const label = document.createElement('label'); label.textContent = spec.label;
      const input = document.createElement('input'); input.type = 'number'; input.min = String(spec.min); input.max = String(spec.max); input.step = '1'; input.value = String(saved.settings[spec.key] ?? spec.default); input.setAttribute('aria-label', spec.label);
      input.onchange = () => {
        const value = Number(input.value);
        if (!Number.isInteger(value) || value < spec.min || value > spec.max) { input.value = String(saved.settings[spec.key] ?? spec.default); return; }
        // Removing a focused input can dispatch another native change event.
        // Ignore the already-applied value before remounting to prevent reentrant DOM removal.
        if (Number(saved.settings[spec.key] ?? spec.default) === value) return;
        saved.settings[spec.key] = value; this.save(); void this.render();
      };
      label.append(input); controls.append(label);
    }
    card.append(controls);
  }
  diagnostics() { return { mounted: this.mounted.size, subscriptions: this.subscriptions }; }
  destroy() { this.dead = true; this.refreshGeneration++; this.generation++; this.clear(); }
}
