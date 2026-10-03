import test from 'node:test';
import assert from 'node:assert/strict';
import {observationGaps,validateDataset} from '../src/math.mjs';
import {optionsAsOf,sessionLevels} from '../src/analytics.mjs';
const time = value => Date.parse(value)/1000;
const bar = value => ({time:time(value),open:10,high:13,low:9,close:12,volume:7,availableTime:time('2026-10-03T18:00:00Z'),receiptTime:time('2026-10-03T18:00:00Z'),finality:'unverified REST observation',observationScope: value>='2026-10-02T13:30:00Z'&&value<'2026-10-02T20:00:00Z'?'us-cash-reference-2026-v2:2026-10-02':null});
test('REST gap counts exclude overnight and extended-hours interruptions',()=>{
  const bars=['2026-10-01T19:58:00Z','2026-10-01T19:59:00Z','2026-10-02T08:00:00Z','2026-10-02T13:30:00Z','2026-10-02T13:32:00Z','2026-10-02T23:59:00Z'].map(bar);
  assert.deepEqual(observationGaps(bars),[{after:time('2026-10-02T13:30:00Z'),missing:1}]);
});
test('REST observations cannot acquire session or legacy options truth',()=>{
  const bars=[bar('2026-10-02T13:30:00Z')];
  assert.deepEqual(sessionLevels(bars,'QQQ'),{high:null,low:null,open:null,complete:false,label:'REST completion unverified; session levels withheld'});
  const options=optionsAsOf({kind:'recorded',instrument:'QQQ',provenance:{restObservation:true},options:[{availableAt:0}]},bars);
  assert.equal(options.status,'unavailable');assert.equal(options.result,null);
});
test('Captured dataset validates units/times without finalized-bar conversion',()=>{
  const value={id:'schwab-qqq-example',kind:'recorded',instrument:'QQQ',contract:'QQQ',source:'Schwab USD/share',quality:'unverified completion',intervalSeconds:60,bars:[bar('2026-10-02T23:59:00Z')],provenance:{restObservation:true}};
  assert.equal(validateDataset(value).bars[0].finality,'unverified REST observation');
  assert.throws(()=>validateDataset({...value,bars:[{...value.bars[0],availableTime:0}]}));
});

test('Unknown or closed-session scopes cannot become missing-market claims',()=>{assert.deepEqual(observationGaps([{time:0,observationScope:null},{time:600,observationScope:null}]),[]);});

test('Observation replay event availability is receipt, distinct from candle time',async()=>{
  const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
  const {join}=await import('node:path');const {tmpdir}=await import('node:os');const {pathToFileURL}=await import('node:url');
  const {default:ts}=await import('typescript');const folder=await mkdtemp(join(tmpdir(),'schwab-replay-'));
  try {
    const source=(await readFile(new URL('../src/replay.ts',import.meta.url),'utf8')).replace("'./math.mjs'",JSON.stringify(new URL('../src/math.mjs',import.meta.url).href));
    const output=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
    await writeFile(join(folder,'replay.mjs'),output);const {Replay}=await import(pathToFileURL(join(folder,'replay.mjs')));
    const bars=['2026-10-02T13:30:00Z','2026-10-02T13:31:00Z'].map(bar);
    const replay=new Replay({id:'schwab-test',kind:'recorded',source:'Schwab synthetic response',quality:'unverified completion',instrument:'QQQ',contract:'QQQ',intervalSeconds:60,bars,provenance:{restObservation:true}});
    replay.seek(1);let event;replay.subscribeEvents(value=>event=value);replay.step();
    assert.equal(event.sourceTime,Date.parse('2026-10-03T18:00:00Z'));
    assert.equal(event.bar.time,Date.parse('2026-10-02T13:31:00Z')/1000);
    assert.equal(event.bar.finality,'unverified REST observation');replay.dispose();
  } finally {await rm(folder,{recursive:true,force:true});}
});


test('Damaged REST metadata is rejected and provenance alone withholds session truth',()=>{
  const original={id:'schwab-qqq-example',kind:'recorded',instrument:'QQQ',contract:'QQQ',source:'Schwab',quality:'unknown completion',intervalSeconds:60,bars:[bar('2026-10-02T13:30:00Z')],provenance:{restObservation:true}};
  for(const field of ['availableTime','receiptTime','finality']) {
    const damaged=structuredClone(original);delete damaged.bars[0][field];
    assert.throws(()=>validateDataset(damaged),/REST observation metadata/);
    assert.equal(sessionLevels(damaged.bars,'QQQ',damaged.provenance).high,null);
    assert.equal(sessionLevels(damaged.bars,'QQQ',damaged.provenance).open,null);
  }
  const damaged=structuredClone(original);delete damaged.provenance.restObservation;
  assert.throws(()=>validateDataset(damaged),/REST observation provenance/);
});
