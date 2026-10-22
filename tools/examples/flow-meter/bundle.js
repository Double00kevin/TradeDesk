// Example runtime tool, tool API 2 (docs/TOOLS.md#api): buy / sell / unknown-side volume of the panel's market over a trailing
// window of exchange time, plus the quote. Hand-written ES module, no build step; install it from Manage tools… (untrusted:
// it runs sandboxed). Prints with an unknown aggressor side are counted apart, never given a side.
export function mount(c) {
  const win = c.settings.window * 1e6, prints = [];
  let quote = null;
  const el = c.element; el.style.padding = '6px';
  const draw = () => {
    const last = prints.length ? prints[prints.length - 1].time : 0;
    while (prints.length && prints[0].time < last - win) prints.shift();
    let buy = 0, sell = 0, unknown = 0; for (const p of prints) { if (p.side > 0) buy += p.size; else if (p.side < 0) sell += p.size; else unknown += p.size; }
    const side = c.settings.side, rows = [];
    if (side !== 'sell') rows.push('Buy volume: ' + buy);
    if (side !== 'buy') rows.push('Sell volume: ' + sell);
    rows.push('Unknown side: ' + unknown, 'Delta (known sides): ' + (buy - sell), 'Window: ' + c.settings.window + ' s of exchange time');
    if (c.settings.showQuote && quote) rows.push('Bid ' + quote.bid + ' × ' + quote.bidSize + ' · Ask ' + quote.ask + ' × ' + quote.askSize + ' · Last ' + quote.last);
    el.textContent = ''; for (const r of rows) { const d = document.createElement('div'); d.textContent = r; el.append(d); }
  };
  const offQ = c.subscribe('quote', q => { quote = q; draw(); });
  const offT = c.subscribe('trades', t => { if (t.reset) prints.length = 0; for (const p of t.prints) prints.push(p); draw(); });
  c.report('watching ' + c.market.instrument);
  return { destroy() { offQ(); offT(); } };
}
