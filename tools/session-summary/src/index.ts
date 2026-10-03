import type { ToolContext, ToolInstance } from '../../../src/contracts';
export function mount(context: ToolContext): ToolInstance {
  const render = () => {
    const state = context.getState(); const lookback = Number(context.settings.lookback || 30); const bars = state.bars.slice(-lookback);
    const first = bars[0], last = bars.at(-1);
    context.element.replaceChildren(); if (!first || !last) { context.element.textContent = 'No replay bars'; return; }
    const metrics = [['High', Math.max(...bars.map(b => b.high)).toFixed(2)], ['Low', Math.min(...bars.map(b => b.low)).toFixed(2)], ['Net change', (last.close - first.open).toFixed(2) + ' pt'], ['Volume', bars.reduce((n, b) => n + b.volume, 0).toLocaleString('en-US')]];
    const grid = document.createElement('div'); grid.className = 'summary-grid';
    for (const [name, value] of metrics) { const item = document.createElement('div'); const label = document.createElement('span'); label.textContent = name; const number = document.createElement('strong'); number.textContent = value; item.append(label, number); grid.append(item); }
    const caption = document.createElement('p'); caption.className = 'tool-caption'; caption.textContent = `${bars.length} minute bars at replay cursor · ${state.dataset.kind}. Missing minutes remain missing. A bounded lookback, not a complete session.`;
    context.element.append(grid, caption);
  };
  const off = context.subscribe(render);
  return { destroy() { off(); context.element.replaceChildren(); } };
}
