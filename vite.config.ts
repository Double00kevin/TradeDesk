import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
export default defineConfig({
  plugins: [{name:'proof-dockview-css',generateBundle(){
    // 8.4.0's npm ESM entry omits CSS; extract its official UMD CSS without a second runtime.
    const source=readFileSync('node_modules/dockview-core/dist/dockview-core.js','utf8');
    const match=source.match(/s\.textContent = ("(?:[^"\\]|\\.)*");/);
    if(!match)throw Error('Pinned Dockview stylesheet not found');
    this.emitFile({type:'asset',fileName:'proof-dockview.css',source:JSON.parse(match[1])});
    this.emitFile({type:'asset',fileName:'proof-dockview-LICENCE.txt',source:readFileSync('node_modules/dockview-core/LICENCE.md','utf8')});
  }}],
  build: { outDir: 'dist', rollupOptions:{input:['index.html','desk.html','desk-popout.html','dockview-proof.html','proof-chart.html','proof-popout.html','workspace.html','workspace-panel.html','workspace-popout.html']} },
  server: { host: '127.0.0.1', strictPort: true }
});
