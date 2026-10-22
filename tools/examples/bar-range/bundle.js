// Example study module, tool API 2 kind "study" (docs/TOOLS.md#studies): install it trusted from Manage tools…, then add
// "Bar range (tool bar-range 1.0.0)" from a chart's Studies dialog. Bars arrive in ticks; the output unit is a price distance.
export function register(host) {
  host.registerStudy({
    id: 'range', label: 'Bar range', place: 'pane', input: 'bars',
    outputs: [['range', 'Range'], ['avg', 'Average range']], units: { range: 'distance', avg: 'distance' },
    params: { length: [1, 200, 14, 'int'] },
    // range[i] = high − low (ticks); avg[i] = mean of the last `length` ranges, null until `length` bars exist.
    compute: ({ bars, p }) => {
      const range = bars.map(b => b.high - b.low), avg = range.map((_, i) => i + 1 < p.length ? null : range.slice(i + 1 - p.length, i + 1).reduce((s, v) => s + v, 0) / p.length);
      return { range, avg };
    },
  });
}
