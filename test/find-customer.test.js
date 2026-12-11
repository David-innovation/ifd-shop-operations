'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* A customer back in the shop weeks after a quote has to be easy to find, whatever they remember of it. */
const quote={id:'q',ref:'M-4184',status:'open',customer:{name:'Mrs Jean McAllister',phone:'07700 900555',postcode:'G83 0AA',address:'4 Loch View'},lines:{},
  quotes:{q1:{at:'2026-11-20T10:00:00Z',n:1,lines:[{label:'Carpet',price:940}]}},brief:{choices:[{k:'c1',title:'Velvet Dreams Carpet Silver',unit:'m'}]}};
const sold={id:'s',ref:'M-4107',status:'done',customer:{name:'Mr Reid',phone:'07700900111',postcode:'G13 4AB'},lines:{l1:{title:'Kensington Oak 8mm Laminate',qty:8,unit:'packs'}},invoice:{number:'INV-0042'}};
const found=term=>L.searchJobs([quote,sold],term).map(j=>j.id).join();
test('a saved quote is found by name, mobile, postcode, quote number or the floor that was quoted',()=>{
  assert.equal(found('mcallister'),'q');assert.equal(found('07700 900555'),'q');assert.equal(found('g830aa'),'q');
  assert.equal(found('M-4184-Q1'),'q','the number printed on the quote');
  assert.equal(found('velvet dreams'),'q','the floor on a quote that was never turned into an order');
  assert.equal(found('kensington'),'s');assert.equal(found('inv-0042'),'s');
});
test('words can come in any order, and every word has to match',()=>{
  assert.equal(found('mcallister jean'),'q');assert.equal(found('silver velvet'),'q');
  assert.equal(found('mcallister kensington'),'','two words from two different customers find nobody');
  assert.equal(found('nobody'),'');assert.equal(found(''),'q,s','an empty search leaves the list alone');
});
