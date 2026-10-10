import type { Dataset, OrderedBarEvent, ReplayState, HistoryClockPort } from './contracts';
import { findGaps, observationGaps, validateDataset } from './math.mjs';
export class Replay {
  private stateListeners = new Set<(state: ReplayState) => void>();
  private eventListeners = new Set<(event: OrderedBarEvent) => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private sequence = 0; private epoch = 0;
  state: ReplayState;
  historyClock:HistoryClockPort|null=null;
  historyPending=false;
  constructor(dataset: Dataset) { if(dataset.provenance?.restObservation || dataset.id.startsWith('schwab-') || dataset.provenance?.archiveObservation || dataset.id.startsWith('history-'))validateDataset(dataset); this.state = { dataset, bars: [], timeframe: 60, cursor: 0, playing: false, gaps: [] }; this.seek(Math.min(60, dataset.bars.length)); }
  subscribe(fn: (state: ReplayState) => void) { this.stateListeners.add(fn); fn(this.state); return () => { this.stateListeners.delete(fn); }; }
  subscribeEvents(fn: (event: OrderedBarEvent) => void) { this.eventListeners.add(fn); return () => { this.eventListeners.delete(fn); }; }
  emit() { for (const fn of this.stateListeners) { try { fn(this.state); } catch (error) { console.error('State subscriber failed', error); } } }
  seek(cursor: number) {
    if(this.historyClock||this.historyPending)return;
    this.epoch++; this.sequence = 0;
    this.state.cursor = Math.max(1, Math.min(this.state.dataset.bars.length, Math.floor(cursor)));
    this.state.bars = this.state.dataset.bars.slice(0, this.state.cursor);
    this.state.gaps = this.state.dataset.provenance.restObservation ? observationGaps(this.state.bars) : findGaps(this.state.bars, this.state.dataset.intervalSeconds); this.emit();
  }
  withhold() {this.epoch++;this.sequence=0;this.state.cursor=0;this.state.bars=[];this.state.gaps=[];this.emit();}
  step() {
    if(this.historyClock){void this.historyClock.step();return;}if(this.historyPending)return;
    if (this.state.cursor >= this.state.dataset.bars.length) { this.pause(); return; }
    const bar = this.state.dataset.bars[this.state.cursor++];
    this.state.bars = this.state.dataset.bars.slice(0, this.state.cursor);
    this.state.gaps = this.state.dataset.provenance.restObservation ? observationGaps(this.state.bars) : findGaps(this.state.bars, this.state.dataset.intervalSeconds);
    const event: OrderedBarEvent = { delivery: 'ordered', kind: 'bar', sequence: ++this.sequence, epoch: this.epoch, sourceTime: (bar.availableTime ?? (bar.time + this.state.dataset.intervalSeconds)) * 1000, bar };
    for (const fn of this.eventListeners) { try { fn(event); } catch (error) { console.error('Event subscriber failed', error); } }
    this.emit(); if (this.state.cursor === this.state.dataset.bars.length) this.pause();
  }
  play(speed: number) { if(this.historyClock){this.historyClock.play(speed);return;}if(this.historyPending)return;this.pause(); if (this.state.cursor === this.state.dataset.bars.length) this.seek(1); this.state.playing = true; this.timer = setInterval(() => this.step(), 1000 / speed); this.emit(); }
  pause() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.state.playing = false; this.emit(); }
  prepareHistory(){this.pause();this.historyPending=true;this.withhold();}
  attachHistory(clock:HistoryClockPort){this.historyPending=false;this.historyClock=clock;}
  detachHistory(){this.historyClock=null;this.historyPending=false;}
  publishHistory(bars:Dataset['bars'],playing:boolean){this.state.bars=bars;this.state.cursor=bars.length;this.state.playing=playing;this.state.gaps=[];this.emit();}
  load(dataset: Dataset) { if(dataset.provenance?.restObservation || dataset.id.startsWith('schwab-') || dataset.provenance?.archiveObservation || dataset.id.startsWith('history-'))validateDataset(dataset); this.pause(); this.state.dataset = dataset; this.seek(Math.min(60, dataset.bars.length)); }
  dispose() { this.pause(); this.stateListeners.clear(); this.eventListeners.clear(); }
  diagnostics() { return { stateSubscribers: this.stateListeners.size, eventSubscribers: this.eventListeners.size, timer: Boolean(this.timer), epoch: this.epoch, sequence: this.sequence }; }
}
