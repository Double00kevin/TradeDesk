import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {validateCalendars,calendarAt,localStamp} from '../src/instrument-calendar.mjs';
const source=JSON.parse(await readFile(new URL('../config/instruments/calendars-v1.json',import.meta.url),'utf8'));const fixtures=JSON.parse(await readFile(new URL('./fixtures/calendars-s00.json',import.meta.url),'utf8'));const pack=validateCalendars({...source,calendars:[...source.calendars,...fixtures.calendars]});
const at=t=>calendarAt(pack,'calendar:arca-core-examples',t);
test('A04 source-backed DST, half-open and early-close boundary expectations',()=>{
 assert.equal(at('2026-03-06T14:29:59Z').status,'closed');assert.equal(at('2026-03-06T14:30:00Z').status,'open');assert.equal(at('2026-03-06T21:00:00Z').status,'closed');assert.equal(at('2026-03-06T21:00:00Z').auction,'2026-03-06T21:00:00Z');
 assert.equal(at('2026-03-09T13:30:00Z').status,'open');assert.equal(at('2026-11-02T14:29:59Z').status,'closed');assert.equal(at('2026-11-02T14:30:00Z').status,'open');assert.equal(at('2026-11-26T16:00:00Z').status,'closed');assert.equal(at('2026-11-27T17:59:59Z').status,'open');assert.equal(at('2026-11-27T18:00:00Z').status,'closed');assert.equal(at('2026-12-01T16:00:00Z').status,'unknown');assert.equal(at('2026-11-25T16:00:00Z').status,'unknown');
 assert.equal(localStamp(Date.parse('2026-10-08T13:30:00Z'),'America/New_York'),'2026-10-08T09:30:00');
});
test('A04 synthetic overnight, breaks, mixed-zone DST, 24-hour and unsupported coverage',()=>{
 const chicago=t=>calendarAt(pack,'fixture:chicago',t);assert.equal(chicago('2026-03-08T22:00:00Z').tradingDate,'2026-03-09');assert.equal(chicago('2026-03-09T20:00:00Z').status,'break');assert.equal(chicago('2026-03-09T20:30:00Z').status,'open');assert.equal(chicago('2026-03-09T21:00:00Z').status,'unknown');assert.equal(chicago('2026-03-09T20:00:00Z').evidence.evidence,'synthetic-fixture');
 assert.equal(localStamp(Date.parse('2026-03-09T13:00:00Z'),'America/Chicago'),'2026-03-09T08:00:00');assert.equal(localStamp(Date.parse('2026-03-09T13:00:00Z'),'Europe/Berlin'),'2026-03-09T14:00:00');assert.equal(calendarAt(pack,'fixture:always','2030-01-01T23:59:59Z').status,'open');assert.equal(calendarAt(pack,'missing','2030-01-01T01:00:00Z').status,'unknown');assert.throws(()=>at('2026-11-01T01:30:00'),/UTC/);assert.throws(()=>at('2026-02-30T12:00:00Z'),/UTC/);
});
test('A04 reject invalid zones, overlapping intervals, offset mismatches and fixture truth claims',()=>{
 for(const mutate of [p=>p.calendars[0].zone='invented/zone',p=>p.calendars[0].days.push(p.calendars[0].days[0]),p=>p.calendars[0].days[0].intervals[0].localStart='2026-03-06T08:30:00']){const bad=structuredClone(source);mutate(bad);assert.throws(()=>validateCalendars(bad));}
 const bad=structuredClone(fixtures);bad.calendars[0].days[0].evidence.evidence='primary-source';assert.throws(()=>validateCalendars(bad));
});
