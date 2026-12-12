'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8')),plain=x=>JSON.parse(JSON.stringify(x));
/* One salesperson stays with a customer from start to finish: the first member of the shop to deal with them. */
test('the name given when the measure was booked is the salesperson, whoever does the later steps',()=>{
 const j={salesperson:{name:' Libby ',at:'2026-12-01T10:00:00Z'},quotes:{q1:{at:'2026-12-03T10:00:00Z',byName:'Sam',lines:[{label:'Flooring',price:100}]}},accepted:{at:'2026-12-05T10:00:00Z',byName:'David'}};
 assert.deepEqual(plain(L.salesperson(j)),{name:'Libby',at:'2026-12-01T10:00:00Z',from:'booked'});
});
test('a job with no name from its booking takes the first person to quote, chase or sell it',()=>{
 const j={quotes:{q2:{at:'2026-12-04T10:00:00Z',byName:'Sam',lines:[{label:'Flooring',price:100}]},q1:{at:'2026-12-03T10:00:00Z',byName:'Libby',lines:[{label:'Flooring',price:90}]}},chase:{c1:{at:'2026-12-04T12:00:00Z',byName:'Kirsty'}},accepted:{at:'2026-12-05T10:00:00Z',byName:'David'}};
 assert.deepEqual(plain(L.salesperson(j)),{name:'Libby',at:'2026-12-03T10:00:00Z',from:'quote'});
 assert.equal(L.salesperson({chase:{c1:{at:'2026-12-02T12:00:00Z',byName:'Kirsty'}},quotes:{q1:{at:'2026-12-03T10:00:00Z',byName:'Libby',lines:[{label:'Flooring',price:90}]}}}).name,'Kirsty');
 assert.equal(L.salesperson({accepted:{at:'2026-12-05T10:00:00Z',byName:'David'}}).name,'David');
});
test('a website order or a job nobody has put a name to has no salesperson, and system names never count',()=>{
 assert.deepEqual(plain(L.salesperson({})),{name:'',at:'',from:''});assert.equal(L.salesperson(null).name,'');assert.equal(L.salesperson({salesperson:{name:'  '}}).name,'');
 assert.equal(L.salesperson({quotes:{q1:{at:'2026-12-03T10:00:00Z',byName:'The system',lines:[{label:'Flooring',price:90}]}},accepted:{at:'2026-12-05T10:00:00Z',byName:'Shop'}}).name,'');
 assert.equal(L.salesperson({quotes:{q1:{at:'2026-12-01T10:00:00Z',byName:'SIMULATED TEST – NO STOCK MOVED',lines:[{label:'Flooring',price:90}]}},accepted:{at:'2026-12-02T10:00:00Z',byName:'TEST ONLY'}}).name,'','a practice or simulated run is nobody’s sale');
 assert.equal(L.salesperson({chase:{c1:{at:'2026-12-01T10:00:00Z',byName:'Customer online'},c2:{at:'2026-12-01T11:00:00Z',byName:'Automatic quote notification'}},quotes:{q1:{at:'2026-12-03T10:00:00Z',byName:'Libby',lines:[{label:'Flooring',price:90}]}}}).name,'Libby','the customer accepting online is not a salesperson');
});
test('measures go in within three days: the wait is counted and said plainly when it is too long',()=>{
 assert.equal(L.MEASURE_WITHIN_DAYS,3);assert.equal(L.daysAhead('2026-12-15','2026-12-12'),3);assert.equal(L.measureTooFar('2026-12-15','2026-12-12'),false);assert.equal(L.measureTooFar('2026-12-16','2026-12-12'),true);
 assert.equal(L.measureWaitNote('2026-12-14','2026-12-12'),'');assert.equal(L.measureWaitNote('2026-12-19','2026-12-12'),'That is 7 days away. Measures are done within 3 days so the customer is not left waiting and shopping around. Pick an earlier day, or send someone else.');
 assert.equal(L.measureWaitNote('','2026-12-12'),'');assert.equal(L.daysAhead('2027-01-02','2026-12-30'),3);
});
