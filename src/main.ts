import {mountInstrumentInspector} from './instrument-inspector';
import { mountDesk } from './desk';
import './style.css';
import './readout.css';
import type { Dataset, Layout } from './contracts';
import { validateDataset, sma, aggregate } from './math.mjs';
import { Replay } from './replay';
import { mountChart, chartDiagnostics } from './chart-host';
import { ToolHost } from './tools';
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `<header class="desk-header"><div class="brand"><span class="brand-mark">T</span><h1>TradeDesk</h1><span class="mode">Offline replay</span></div><span class="local-note">Local data · no provider connection</span></header>
<main><section class="workspace"><div class="workspace-heading"><div><h2><span id="instrument-name">NQ</span> <span id="contract"></span></h2><div id="provenance" class="muted"></div></div><div class="price-block"><span>Replay close</span><strong id="price">—</strong></div></div>
<div class="chart-toolbar"><label>Source <select id="dataset" aria-label="Dataset"></select></label><label>Instrument <select id="symbol" aria-label="Instrument"><option>NQ</option></select></label><label>Timeframe <select id="timeframe" aria-label="Timeframe"><option value="60">1 minute</option><option value="300">5 minutes</option><option value="900">15 minutes</option></select></label><button id="fit">Fit chart</button><span class="legend"><i></i>SMA 10</span></div>
<div class="bar-readout" aria-label="Displayed bar OHLCV"><span>Displayed bar</span><span>O <strong id="bar-open"></strong></span><span>H <strong id="bar-high"></strong></span><span>L <strong id="bar-low"></strong></span><span>C <strong id="bar-close"></strong></span><span>V <strong id="bar-volume"></strong></span></div>
<div id="chart" role="img" aria-label="NQ replay candlestick chart with SMA 10 and volume"></div>
<div class="replay-toolbar"><button id="play">Play</button><button id="step">Next bar</button><button id="reset">Reset</button><label>Speed <select id="speed" aria-label="Replay speed"><option value="1">1×</option><option value="4">4×</option><option value="8">8×</option></select></label><input id="cursor" type="range" aria-label="Replay position" min="1"><output id="position"></output></div>
<div class="data-state"><div><span>Source time · UTC</span><strong id="time">—</strong></div><div><span>SMA 10 · displayed bars</span><strong id="sma">Warming up</strong></div><div><span>Coverage at cursor</span><strong id="gaps"></strong></div></div><p id="quality" class="quality"></p><p id="gap-detail" class="gap-detail"></p></section>
<aside><div class="tools-heading"><h2>Workspace tools</h2><button id="refresh">Refresh catalog</button></div><div class="catalog-controls"><select id="tool-choice" aria-label="Available tools"></select><button id="add">Add tool</button></div><p id="catalog-state" class="muted"></p><div id="tools"></div><p class="trust-note">Installed local tools are trusted code. They share this page’s privileges.</p></aside></main>
<section class="offline-diagnostics"><details><summary>Offline pipeline diagnostics</summary><button id="diagnostics-refresh">Refresh diagnostics</button><pre id="offline-diagnostics" role="status">Loading diagnostics</pre></details></section>
<footer><span id="save-state">Loading workspace…</span><span>Historical replay · data-only</span><a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Charts by TradingView</a></footer>`;
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let inspector:ReturnType<typeof mountInstrumentInspector>|undefined;
let disposed = false; let replay: Replay; let toolHost: ToolHost; let chart: ReturnType<typeof mountChart>; let off: (() => void) | undefined;
let sourceGeneration = 0; let desk: ReturnType<typeof mountDesk> | undefined;
let layout: Layout; let saving: Promise<unknown> = Promise.resolve(); let dirty = false;
const saveState = element('save-state');
function snapshot(): Layout { return { ...layout, tools: layout.tools.map(t => ({ ...t, settings: { ...t.settings } })), dataset: replay.state.dataset.id, timeframe: replay.state.timeframe, cursor: replay.state.cursor, desk: desk?.snapshot() || layout.desk }; }
function save() {
  if (disposed) return;
  const value = snapshot(); layout = Object.assign(layout, value); dirty = true; saveState.textContent = 'Saving workspace…';
  saving = saving.catch(() => {}).then(async () => {
    const response = await fetch('/api/layout', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), keepalive: true });
    if (!response.ok) throw Error('Layout could not be saved'); dirty = false; saveState.textContent = 'Workspace saved locally';
  }).catch(() => { saveState.textContent = 'Save failed · keep this window open and retry'; });
}
async function readJSON(path: string) { const response = await fetch(path); if (!response.ok) throw Error(`Unavailable: ${path}`); return response.json(); }
function catalogControls() {
  const choice = element<HTMLSelectElement>('tool-choice'); choice.replaceChildren();
  for (const tool of toolHost.catalog.tools) { const option = document.createElement('option'); option.value = tool.id; option.textContent = `${tool.title} · ${tool.version}`; choice.append(option); }
  if (!choice.options.length) { const option = document.createElement('option'); option.textContent = 'No local tools installed'; choice.append(option); }
  element<HTMLButtonElement>('add').disabled = !toolHost.catalog.tools.length;
  element('catalog-state').textContent = `${toolHost.catalog.tools.length} local tool(s)` + (toolHost.catalog.rejected.length ? ' · ' + toolHost.catalog.rejected.map(t => `${t.id}: ${t.reason}`).join('; ') : ' · independently built bundles');
}
async function refresh() { try { await toolHost.refresh(); catalogControls(); } catch (e) { element('catalog-state').textContent = String(e); } }
async function boot() {
  const metas: Omit<Dataset, 'bars'>[] = await readJSON('/api/datasets');
  const stored = await readJSON('/api/layout') as Layout | null;
  layout = stored || { version: 1, dataset: metas.find(d => d.id === 'recorded-nq')?.id || metas.find(d => d.kind === 'recorded')?.id || 'synthetic-nq', timeframe: 60, cursor: 60, tools: [] };
  const selected = metas.find(d => d.id === layout.dataset) || metas[0];
  const dataset = validateDataset(await readJSON('/api/history?dataset=' + encodeURIComponent(selected.id))) as Dataset;
  replay = new Replay(dataset); replay.state.timeframe = layout.timeframe; replay.seek(layout.cursor);
  chart = mountChart(element('chart'));
  inspector=mountInstrumentInspector(element('chart'));await inspector.ready;
  const source = element<HTMLSelectElement>('dataset');
  const symbol=element<HTMLSelectElement>('symbol');symbol.replaceChildren();for(const name of [...new Set(metas.map(m=>m.instrument))]){const o=document.createElement('option');o.value=name;o.textContent=name;symbol.append(o);}
  for (const meta of metas) { const option = document.createElement('option'); option.value = meta.id; option.textContent = meta.kind === 'recorded' ? `Recorded ${meta.provenance.provider ? String(meta.provenance.provider)+' ' : ''}${String(meta.provenance.dayUTC || 'bounded slice')} · ${meta.contract}` : 'Synthetic · intentional gap'; source.append(option); }
  source.value = dataset.id; element<HTMLSelectElement>('timeframe').value = String(layout.timeframe);
  off = replay.subscribe(state => {
    inspector!.update(state.dataset);chart.render(state,inspector!.record(state.dataset));
    element('chart').setAttribute('aria-label',`${state.dataset.instrument} ${state.dataset.contract} replay chart`);
    const last = state.bars.at(-1)!; const displayed = aggregate(state.bars, state.timeframe); const displayBar = displayed.at(-1)!; const average = sma(displayed, 10).at(-1);
    for (const field of ['open', 'high', 'low', 'close', 'volume'] as const) element('bar-' + field).textContent = field==='volume'?String(displayBar[field]):inspector!.format(displayBar[field],state.dataset);
    element('price').textContent = inspector!.format(last.close,state.dataset);
    element('contract').textContent = state.dataset.contract; element('instrument-name').textContent=state.dataset.instrument;symbol.value=state.dataset.instrument;
    element('provenance').textContent = `${state.dataset.kind === 'recorded' ? 'Recorded' : 'Synthetic'} · ${state.dataset.source}`;
    element('time').textContent = new Date(((state.dataset.provenance.restObservation || state.dataset.provenance.archiveObservation) ? last.time : last.time + state.dataset.intervalSeconds) * 1000).toISOString().replace('T', ' ').slice(0, 19) + (state.dataset.provenance.restObservation ? ' candle start; completion unknown' : state.dataset.provenance.archiveObservation ? ' archival minute start; completion unknown' : '');
    element('sma').textContent = average ? inspector!.format(average.value,state.dataset) : 'Warming up';
    const missing = state.gaps.reduce((n, g) => n + g.missing, 0);
    element('gaps').textContent = state.dataset.provenance.restObservation ? `${missing} unobserved cash-reference minute(s); other hours unknown` : state.dataset.provenance.archiveObservation ? `${missing} unobserved interior minute(s); requested-window gaps in manifest; CME schedule unknown` : missing ? `${missing} missing minute(s)` : 'No missing minutes in slice'; element('gaps').className = missing ? 'warning' : '';
    element('gap-detail').textContent = state.gaps.length ? 'Missing intervals are not filled. ' + state.gaps.map(g => `${new Date(g.after * 1000).toISOString().slice(11, 16)} UTC → ${g.missing} missing min`).join(' · ') : 'Coverage describes only this bounded slice; it does not establish a complete session.';
    element('quality').textContent = state.dataset.quality + (state.dataset.provenance.restObservation ? ' | Offline durable capture; latest quote freshness not inferred.' : '');
    element('position').textContent = `${state.cursor} / ${state.dataset.bars.length}`;
    const cursor = element<HTMLInputElement>('cursor'); cursor.max = String(state.dataset.bars.length); cursor.value = String(state.cursor);
    element('play').textContent = state.playing ? 'Pause' : 'Play';
  });
  desk = mountDesk(replay, metas, layout.desk, save, snapshot, ()=>saving.catch(()=>{}));
  toolHost = new ToolHost(element('tools'), replay, layout, save); await refresh();
  source.onchange = async () => {
    const generation = ++sourceGeneration; const selectedId = source.value;
    replay.pause(); saveState.textContent = 'Loading selected source…';
    try {
      const next = validateDataset(await readJSON('/api/history?dataset=' + encodeURIComponent(selectedId))) as Dataset;
      if (disposed || generation !== sourceGeneration || source.value !== selectedId) return;
      replay.load(next); save();
    } catch (e) {
      if (disposed || generation !== sourceGeneration) return;
      source.value = replay.state.dataset.id; saveState.textContent = `Selected source unavailable: ${String(e)}; previous chart retained`;
    }
  };
  symbol.onchange=()=>{const target=metas.find(m=>m.instrument===symbol.value&&m.kind==='recorded')||metas.find(m=>m.instrument===symbol.value);if(target){source.value=target.id;source.dispatchEvent(new Event('change'));}};
  element<HTMLSelectElement>('timeframe').onchange = event => { replay.state.timeframe = Number((event.target as HTMLSelectElement).value); replay.emit(); save(); };
  element('play').onclick = () => { replay.state.playing ? replay.pause() : replay.play(Number(element<HTMLSelectElement>('speed').value)); save(); };
  element('step').onclick = () => { replay.pause(); replay.step(); save(); };
  element('reset').onclick = () => { replay.pause(); replay.seek(1); save(); };
  element<HTMLInputElement>('cursor').oninput = event => { const cursor = Number((event.target as HTMLInputElement).value); replay.pause(); replay.seek(cursor); };
  element<HTMLInputElement>('cursor').onchange = save;
  element<HTMLSelectElement>('speed').onchange = () => { if (replay.state.playing) replay.play(Number(element<HTMLSelectElement>('speed').value)); };
  element('fit').onclick = () => chart.fit(); element('refresh').onclick = () => { void refresh(); };
  element('add').onclick = () => { void toolHost.add(element<HTMLSelectElement>('tool-choice').value).catch(e => { element('catalog-state').textContent = String(e); }); };
  saveState.textContent = stored ? 'Workspace restored locally' : 'Offline workspace ready';
  Object.assign(window, { tradeDesk: { diagnostics: () => ({ ...chartDiagnostics(), replay: replay.diagnostics(), tools: toolHost.diagnostics(), dirty, desk: desk?.diagnostics() }), dispose } });
}
function dispose() { if (disposed) return; disposed = true; sourceGeneration++; desk?.destroy(); toolHost?.destroy(); off?.(); replay?.dispose(); chart?.destroy(); inspector?.dispose(); }
window.addEventListener('restore-layout',dispose);
window.addEventListener('pagehide', () => { if (replay && !disposed) { const value = snapshot(); void fetch('/api/layout', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), keepalive: true }); } dispose(); });
boot().catch(error => { app.replaceChildren(); const notice = document.createElement('p'); notice.className = 'fatal'; notice.textContent = `Desk unavailable: ${String(error)}. Check the local fixture and hub; no fallback numbers are shown.`; app.append(notice); });

async function refreshDiagnostics() {
 const target=element('offline-diagnostics');
 try { const d=await readJSON('/api/diagnostics'); target.textContent=JSON.stringify(d,null,2); }
 catch { target.textContent='Diagnostics unavailable; live transports disabled'; }
}
element('diagnostics-refresh').addEventListener('click',refreshDiagnostics);
void refreshDiagnostics();
