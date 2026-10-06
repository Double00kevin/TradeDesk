// Narrow adaptation of V2 indicators/sma.ts at 54bfd8178b4249c6d47d4638c5d31fa783601bdc.
export function sma(bars, period) {
  if (!Number.isInteger(period) || period <= 0) return [];
  const points = []; let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) points.push({ time: bars[i].time, value: sum / period });
  }
  return points;
}
export function findGaps(bars, interval = 60) {
  const gaps = [];
  for (let i = 1; i < bars.length; i++) {
    const missing = Math.round((bars[i].time - bars[i - 1].time) / interval) - 1;
    if (missing > 0) gaps.push({ after: bars[i - 1].time, missing });
  }
  return gaps;
}
export function observationGaps(bars) {
  const gaps=[];
  for(let i=1;i<bars.length;i++) {
    const a=bars[i-1],b=bars[i];
    if(a.observationScope && a.observationScope===b.observationScope) {
      const missing=(b.time-a.time)/60-1;
      if(missing>0)gaps.push({after:a.time,missing});
    }
  }
  return gaps;
}
export function aggregate(bars, seconds) {
  const result = [];
  for (const bar of bars) {
    const time = Math.floor(bar.time / seconds) * seconds;
    const last = result.at(-1);
    if (!last || last.time !== time) result.push({ ...bar, time });
    else { last.high = Math.max(last.high, bar.high); last.low = Math.min(last.low, bar.low); last.close = bar.close; last.volume += bar.volume; }
  }
  return result;
}
export function validateDataset(value) {
  const live=value?.provenance?.liveObservation===true;
  if(live&&(!['rithmic-nqz6','rithmic-esz6'].includes(value.id)||value.contract.toLowerCase()!==value.id.slice(8)||value.instrument!==value.contract.slice(0,2)||value.kind!=='recorded'))throw Error('Invalid owned connection identity');
  if (!value || !['recorded', 'synthetic'].includes(value.kind) || !value.id || !value.instrument || !value.source || !value.contract || !value.quality || value.intervalSeconds !== 60 || !Array.isArray(value.bars) || (!value.bars.length&&!live)) throw Error('Invalid dataset contract');
  const archival = value.provenance?.archiveObservation === true;
  if (value.id.startsWith('history-') && !archival) throw Error('Missing archive provenance');
  if (archival && (value.kind !== 'recorded' || !['NQZ6','ESZ6'].includes(value.contract) || value.instrument !== value.contract.slice(0,2))) throw Error('Invalid archive identity');
  const rest = value.provenance?.restObservation === true;
  if (value.id.startsWith('schwab-') && !rest) throw Error('Missing REST observation provenance');
  if (rest && (value.kind !== 'recorded' || !['QQQ','SPY'].includes(value.instrument) || value.contract !== value.instrument)) throw Error('Invalid REST instrument contract');
  let previous = -Infinity;
  for (const bar of value.bars) {
    if (![bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) || !Number.isInteger(bar.time) || bar.time % 60 || bar.time <= previous || bar.volume < 0 || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) throw Error('Invalid or unordered bar');
    if(Number.isFinite(bar.buyVolume)&&Number.isFinite(bar.sellVolume)&&(bar.buyVolume<0||bar.sellVolume<0||bar.buyVolume+bar.sellVolume>bar.volume+1e-6||(Number.isFinite(bar.unknownVolume)&&(bar.unknownVolume<0||Math.abs(bar.buyVolume+bar.sellVolume+bar.unknownVolume-bar.volume)>1e-6))))throw Error('Invalid aggressor volume');
    if (rest && (!Number.isFinite(bar.availableTime) || !Number.isFinite(bar.receiptTime) || bar.availableTime !== bar.receiptTime || bar.availableTime < bar.time || bar.finality !== 'unverified REST observation')) throw Error('Missing or invalid REST observation metadata');
    if (bar.availableTime !== undefined && (!Number.isFinite(bar.availableTime) || bar.availableTime < bar.time || (!live&&bar.finality !== 'unverified REST observation'))) throw Error('Invalid observation availability');
    if(live&&(!Number.isFinite(bar.receiptTime)||!['forming','locally-closed; finality-unverified','historical-observation; finality-unverified'].includes(bar.finality)))throw Error('Invalid live observation metadata');
    if (archival && (bar.finality !== 'unverified archival observation' || bar.availableTime !== undefined)) throw Error('Invalid archival finality');
    previous = bar.time;
  }
  return value;
}
export function syntheticDataset() {
  const bars = [];
  for (let i = 0; i < 90; i++) {
    if (i === 36 || i === 37) continue;
    const open = 20000 + Math.round((i * 0.8 + Math.sin(i / 5) * 7) * 4) / 4;
    const close = open + (i % 3 - 1) * 1.25;
    bars.push({ time: 1770042600 + i * 60, open, high: Math.max(open, close) + 2, low: Math.min(open, close) - 2, close, volume: 100 + i * 3 });
  }
  return { id: 'synthetic-nq', instrument: 'NQ', contract: 'SYNTHETIC', kind: 'synthetic', source: 'Deterministic test fixture', intervalSeconds: 60, quality: 'Synthetic · intentional 2-minute gap · no market claims', bars, provenance: { generator: 'synthetic-v1' } };
}
