import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {createRegistry,decimal,rational,exactText,add,multiply,safeChartNumber,gridStatus,displayPolicy,resolveDataset,formatPrice} from '../src/instruments.mjs';
const base=JSON.parse(await readFile(new URL('../config/instruments/reference-v1.json',import.meta.url),'utf8'));
const fixtures=JSON.parse(await readFile(new URL('./fixtures/instruments-s00.json',import.meta.url),'utf8'));
const registry=createRegistry({...base,records:[...base.records,...fixtures.records]});
test('A01 qualified aliases, contract identity and extension have no representative symbol ceiling',()=>{
 assert.equal(registry.resolve({namespace:'rithmic',venue:'CME',symbol:'NQZ6'}).record.kind,'instrument');assert.equal(registry.resolve({namespace:'rithmic',venue:'OTHER',symbol:'NQZ6'}).status,'unknown');assert.equal(registry.resolve({namespace:'rithmic',venue:'CME',symbol:'NQ'}).status,'unknown');
 const duplicate=structuredClone(base.records.at(-1));duplicate.id='extension:alternative';const r=createRegistry({...base,records:[...base.records,duplicate]});assert.equal(r.resolve(duplicate.aliases[0]).status,'ambiguous');
 const custom=structuredClone(fixtures.records[0]);custom.id='fixture:thirteenth';custom.assetClass='custom-new-class';assert.equal(createRegistry({...fixtures,records:[...fixtures.records,custom]}).get(custom.id).assetClass,'custom-new-class');
 assert.equal(registry.search().records.some(r=>r.id.startsWith('fixture:')),false);assert.equal(fixtures.records.length,12);assert.notEqual(registry.get('fixture:call').fields.right.value,registry.get('fixture:put').fields.right.value);
});
test('A02 atomic validation, provenance and immutable snapshots never elevate fixtures/live rights',()=>{
 assert.equal(registry.get('instrument:nqz6').aliases[0].evidence,'dated-local-observation');assert.equal(registry.get('product:nq').fields.tick.evidence,'primary-source');assert.equal(registry.get('fixture:decimal').fields.tick.evidence,'synthetic-fixture');assert.equal(registry.get('product:nq').capabilities.licensing,'unknown');
 for(const mutate of [p=>p.schemaVersion=99,p=>p.records.push(p.records[0]),p=>p.records[0].fields.tick.evidence='unknown',p=>p.records[0].fields.tick.value='0',p=>p.records[0].fields.tick.checked=null,p=>p.records[0].fields.tick.checked='2026-02-30']){const bad=structuredClone(base);mutate(bad);assert.throws(()=>createRegistry(bad));}
 const bad=structuredClone(fixtures);bad.records[0].fields.tick.evidence='primary-source';assert.throws(()=>createRegistry(bad));assert.throws(()=>registry.get('product:nq').fields.tick.value='9');assert.equal(registry.get('product:nq').fields.tick.value,'0.25');
});
test('A03 independent exact tick, signed price, fractional and unsafe conversion values',()=>{
 for(const [tick,mult,expected] of [['0.25','20','5'],['0.25','50','12.50'],['0.01','1000','10'],['0.00005','125000','6.25']])assert.equal(Number(exactText(multiply(decimal(tick),decimal(mult)))),Number(expected));
 assert.equal(exactText(add(decimal('-1.25'),decimal('0.25'))),'-1');assert.equal(exactText(add(decimal('110'),rational(1n,128n))),'110.0078125');
 assert.equal(exactText(decimal('9007199254740993')),'9007199254740993');assert.throws(()=>safeChartNumber('9007199254740993'),/Unsafe/);assert.throws(()=>safeChartNumber(9007199254740992),/Unsafe/);assert.throws(()=>safeChartNumber('1e-324'));assert.equal(safeChartNumber('0.00005'),.00005);assert.throws(()=>exactText(rational(1n,3n)));assert.match(formatPrice(9007199254740992),/Blocked/);
});
test('A03 tick bands, unknown grids and raw data preservation',()=>{
 const r=registry.get('fixture:variable');assert.equal(gridStatus(r,'.5'.replace('.','0.')).tick,'0.0001');assert.equal(gridStatus(r,'1').tick,'0.01');assert.equal(gridStatus(r,'1.005').status,'off-grid');assert.equal(gridStatus(registry.get('product:aapl'),'1.005').status,'unknown');
 const raw={open:1.005,close:1.234567,volume:123};const snapshot=structuredClone(raw);assert.equal(formatPrice(raw.close,registry.get('fixture:decimal')),'1.234567');assert.deepEqual(raw,snapshot);assert.equal(displayPolicy(null).status,'legacy');
 const malformed=structuredClone(fixtures);malformed.records[3].tickBands[1].from='0.99';assert.throws(()=>createRegistry(malformed));
});
test('A02 legacy/synthetic dataset resolution cannot impersonate dated provider observations',()=>{
 assert.equal(resolveDataset(registry,{kind:'synthetic',contract:'NQZ6',provenance:{}}).status,'unknown');assert.equal(resolveDataset(registry,{kind:'synthetic',provenance:{s00ReferenceId:'fixture:decimal'}}).record.id,'fixture:decimal');assert.equal(resolveDataset(registry,{kind:'recorded',contract:'NQZ6',provenance:{provider:'rithmic'}}).record.id,'instrument:nqz6');assert.equal(resolveDataset(registry,{kind:'recorded',contract:'NQZ6',provenance:{provider:'unverified'}}).status,'unknown');
});

test('A01 legacy binding extends from installed aliases and refuses venue ambiguity',()=>{const record=structuredClone(base.records.at(-1));record.id='instrument:custom';record.aliases[0].symbol='CUSTOM';record.aliases[0].namespace='existing-feed';const r=createRegistry({...base,records:[...base.records,record]});assert.equal(resolveDataset(r,{kind:'recorded',contract:'CUSTOM',provenance:{provider:'existing-feed'}}).record.id,record.id);const other=structuredClone(record);other.id='instrument:other';other.aliases[0].venue='OTHER';const ambiguous=createRegistry({...base,records:[...base.records,record,other]});assert.equal(resolveDataset(ambiguous,{kind:'recorded',contract:'CUSTOM',provenance:{provider:'existing-feed'}}).status,'ambiguous');assert.equal(resolveDataset(ambiguous,{kind:'recorded',contract:'CUSTOM',provenance:{provider:'existing-feed',venue:'OTHER'}}).record.id,other.id);});
