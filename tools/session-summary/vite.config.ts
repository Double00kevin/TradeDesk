import { defineConfig } from 'vite';
import manifest from './manifest.json';
// Independent bundle: this build never touches the host's dist directory.
export default defineConfig({ build: { outDir: 'tools/session-summary/dist', emptyOutDir: true, lib: { entry: 'tools/session-summary/src/index.ts', formats: ['es'], fileName: () => 'bundle.js' }, minify: false }, plugins: [{ name: 'tool-manifest', generateBundle() { this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifest, null, 2) }); } }] });
