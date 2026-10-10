export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number; availableTime?: number; receiptTime?: number; finality?: string; observationScope?: string | null };
export type Dataset = { id: string; instrument: string; contract: string; kind: 'recorded' | 'synthetic'; source: string; intervalSeconds: number; quality: string; bars: Bar[]; options?: any[]; provenance: Record<string, unknown> };
export type ReplayState = { dataset: Dataset; bars: Bar[]; timeframe: number; cursor: number; playing: boolean; gaps: { after: number; missing: number }[] };
export type OrderedBarEvent = { delivery: 'ordered'; kind: 'bar'; sequence: number; epoch: number; sourceTime: number; bar: Bar };
export type StateMessage = { delivery: 'latest'; kind: 'replay-state'; sourceTime: number; state: ReplayState };
export type ToolContext = { element: HTMLElement; settings: Record<string, string | number | boolean>; getState(): ReplayState; subscribe(callback: (state: ReplayState) => void): () => void; subscribeEvents(callback: (event: OrderedBarEvent) => void): () => void; signal: AbortSignal };
export type ToolInstance = { destroy(): void };
export type ToolModule = { mount(context: ToolContext): ToolInstance };
export type Manifest = { id: string; title: string; version: string; apiVersion: number; entry: string; delivery: 'latest'; settings: { key: string; label: string; type: 'number'; default: number; min: number; max: number }[]; sha256: string };
export type Catalog = { tools: Manifest[]; rejected: { id: string; reason: string }[] };
export type Layout = { version: 1; dataset: string; timeframe: number; cursor: number; desk?: any; tools: { instance: string; type: string; settings: Record<string, string | number | boolean> }[] };

// Optional S00 DTOs; legacy dataset/tool contracts remain unchanged.
export type FieldEvidence = {value:unknown;evidence:'primary-source'|'dated-local-observation'|'synthetic-fixture'|'unknown';source:string|null;checked:string|null;effectiveFrom:string|null;effectiveTo:string|null;reason:string};
export type InstrumentReference = {id:string;name:string;assetClass:string;kind:'product'|'instrument'|'continuous-view';venue:string;currency:string;underlyingId?:string;fields:Record<string,FieldEvidence>;aliases:{namespace:string;venue:string;symbol:string;evidence:FieldEvidence['evidence'];source:string;checked:string;effectiveFrom?:string|null;effectiveTo?:string|null;reason:string}[];capabilities:Record<string,string>};
export type CalendarResult = {status:'open'|'closed'|'break'|'unknown';tradingDate?:string;zone?:string;version?:string;reason:string};

// S01 is opt-in; fixture receipt/availability time never replaces market event time.
export type HistoryClockState = {cutoff:number;epoch:number;playing:boolean;loading:boolean;error:string|null;checkpointSequence:number;warnings:string[];history:any|null;orderedEvents:any[];timeline:number[];progress:string};
export type HistoryDelivery = {delivery:'ordered';epoch:number;event:any};
export type HistoryClockPort = {state:HistoryClockState;subscribe(fn:(state:HistoryClockState)=>void):()=>void;subscribeEvents(fn:(event:HistoryDelivery)=>void):()=>void;seek(cutoff:number,fromBeginning?:boolean):Promise<void>;step():Promise<void>;play(speed:number):void;pause():void;dispose():void;diagnostics():any};
