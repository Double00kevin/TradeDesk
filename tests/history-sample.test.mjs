import test from 'node:test';import assert from 'node:assert/strict';
import {validateDataset} from '../src/math.mjs';import {sessionLevels,flow} from '../src/analytics.mjs';
const bar={time:1790256600,open:10,high:12,low:9,close:11,volume:20,finality:'unverified archival observation'};
const d={id:'history-databento-nqz6-a',instrument:'NQ',contract:'NQZ6',source:'owned',kind:'recorded',intervalSeconds:60,quality:'unknown completion',provenance:{archiveObservation:true},bars:[bar]};
test('archival provenance cannot turn persistence into session truth',()=>{assert.equal(validateDataset(d),d);assert.equal(sessionLevels([bar],'NQ',d.provenance).high,null);assert.equal(flow([bar],'NQ').delta,null);assert.throws(()=>validateDataset({...d,provenance:{}}));assert.throws(()=>validateDataset({...d,bars:[{...bar,finality:'final'}]}));assert.throws(()=>validateDataset({...d,contract:'NQU6'}));assert.throws(()=>validateDataset({...d,bars:[{...bar,availableTime:bar.time+60}]}));});
