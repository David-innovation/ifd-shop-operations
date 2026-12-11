'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8')),plain=x=>JSON.parse(JSON.stringify(x));
/* Floor preparation is one price to the customer in two parts. The shop stocks and sells the materials, £9 per m² for the
   area that needs it with no minimum. The fitter is paid the labour, £5 per m², and the £150 glue-down LVT minimum sits
   on the labour alone. */
const job=(title,type='',area=20)=>({status:'open',type:'Fitting',ref:'M-PREP1',customer:{name:'Mrs Campbell',email:'c@example.test'},brief:{choices:[{k:'c',title,type,unit:'packs',variantId:'v'}]},rooms:{r0:{n:1,name:'Living room',len:area/4,wid:4,area,want:'c',status:'verified',spec:{floor:'flooring',fitting:true}}},lines:{},quotes:{}});
const goods={c:{cov:2,pack:40}};
test('the price list holds the two rates, and every kind of preparation is their sum',()=>{
 const list=L.priceList({});assert.equal(list.prepMaterial,9);assert.equal(list.prepLabour,5);assert.equal(list.prepScreed,14);assert.equal(list.prepPlywood,14);assert.equal(list.prep,14);assert.equal(list.lvtPrep,14);assert.equal(list.lvtPrepMin,150);
 const own=L.priceList({prepMaterial:10,prepLabour:6,prepScreed:20,lvtPrep:3});assert.equal(own.prepScreed,16,'an old single rate saved in settings no longer applies');assert.equal(own.lvtPrep,16);
 const fields=Array.from(L.PRICE_FIELDS||[]).map(f=>f[0]);if(fields.length){assert.ok(fields.includes('prepMaterial')&&fields.includes('prepLabour'));assert.equal(fields.includes('prepScreed')||fields.includes('prepPlywood')||fields.includes('lvtPrep')||fields.includes('prep'),false);assert.equal(fields.filter(f=>f==='lvtPrepMin').length,1);}
});
test('herringbone, engineered wood and glue-down LVT each split into shop materials and fitter labour',()=>{
 const hb=L.catalogue(job('Royale Oak Herringbone Laminate'),{},goods,{});assert.equal(hb.prep.amount,180);assert.equal(hb.prepLabour.amount,100);assert.equal(hb.prep.needQty,3);assert.equal(hb.prep.needUnit,'bags');
 const wood=L.catalogue(job('Harbour Engineered Oak Plank','Real Wood Flooring'),{},goods,{});assert.equal(wood.prep.amount,180);assert.equal(wood.prepLabour.amount,100);
 const lvt=L.catalogue(job('Natural Oak','LVT Flooring method:glue'),{},goods,{});assert.equal(lvt.prep.amount,180);assert.equal(lvt.prepLabour.amount,150,'£5 per m² would be £100, so the £150 labour minimum applies');assert.match(lvt.prepLabour.text,/minimum £150\.00 labour/);
 const small=L.catalogue(job('Natural Oak','LVT Flooring method:glue',4),{},goods,{});assert.equal(small.prep.amount,36,'materials have no minimum');assert.equal(small.prep.needQty,1);assert.equal(small.prepLabour.amount,150);
 const big=L.catalogue(job('Natural Oak','LVT Flooring method:glue',40),{},goods,{});assert.equal(big.prep.amount,360);assert.equal(big.prepLabour.amount,200);assert.equal(big.prep.needQty,6);
 assert.deepEqual(Array.from(L.quoteRows(job('Royale Oak Herringbone Laminate'),goods)).filter(r=>/prep/.test(r.key)).map(r=>[r.key,r.label,r.must]),[['prep','Floor preparation materials',true],['prepLabour','Floor preparation labour',true]]);
 assert.equal(L.catalogue(job('Royale Oak Laminate'),{},goods,{}).prep,undefined);assert.equal(L.catalogue(job('Royale Oak Laminate'),{},goods,{}).prepLabour,undefined);
});
test('stock is whole bags of screed at 7 m² a bag and whole sheets of plywood at 2.44 m by 1.22 m',()=>{
 assert.deepEqual(plain(L.prepStock('screed',20)),{method:'screed',qty:3,unit:'bags',text:'3 bags of screed (a bag covers about 7 m²)'});
 assert.equal(L.prepStock('screed',7).qty,1);assert.equal(L.prepStock('screed',7.5).qty,2);assert.equal(L.prepStock('screed',1).text,'1 bag of screed (a bag covers about 7 m²)');
 assert.deepEqual(plain(L.prepStock('plywood',20)),{method:'plywood',qty:7,unit:'sheets',text:'7 sheets of plywood (a sheet is 2.44 m × 1.22 m)'});assert.equal(L.prepStock('plywood',2.9).qty,1);assert.equal(L.prepStock('plywood',3).qty,2);
});
test('the labour is the fitter’s money and the materials are the shop’s, on the quote, the discount and what the customer is told',()=>{
 const j=job('Royale Oak Herringbone Laminate');
 j.quotes.q1={at:'2026-12-11T22:00:00Z',n:1,byName:'Libby',rates:{},lines:[{key:'flooring',label:'Flooring',price:480},{key:'fitting',label:'Fitting',price:440},{key:'prep',label:'Floor preparation materials',price:180,needQty:3,needUnit:'bags'},{key:'prepLabour',label:'Floor preparation labour',price:100},{key:'arrangement',label:'Fitting care package',price:30}]};
 const q=L.quoteOf(j),p=L.quoteParts(q);assert.equal(p.shopTotal,690);assert.equal(p.fitTotal,540);assert.equal(L.quoteFitting(q),540,'the sale screen pulls this through as what the customer pays the fitter');
 assert.equal(L.isFitting('Floor preparation labour'),true);assert.equal(L.isFitting('Floor preparation materials'),false);assert.equal(L.isFitting('Floor preparation'),false,'an older single line stays as it was sold');
 assert.equal(L.discounted('Floor preparation labour',100,10),100,'a shop discount never comes off the fitter’s labour');assert.equal(L.discounted('Floor preparation materials',180,10),162);
 const body=L.quoteMessage(j,q,{name:'Innovation Flooring Direct',email:'sales@innovationflooringdirect.com',phone:'0141 952 5200'});
 assert.match(body,/Floor preparation materials: £180\.00/);assert.match(body,/To pay Innovation Flooring Direct: £690\.00/);assert.match(body,/Floor preparation labour: £100\.00/);assert.match(body,/To pay your fitter directly: £540\.00/);
 assert.match(body,/£540\.00 for the fitting and the floor preparation labour is paid straight to your fitter/);assert.match(body,/Your quote includes £280\.00 for preparation/);assert.equal(L.hasSize(body,j),false);
 assert.equal(L.prepOnPrice(j),true);assert.equal(L.preparationEstimate(j,q).included,280);
 const html=require('../lib/quote-email').html({job:j,q,L});assert.match(html,/Floor preparation labour, paid to your fitter/);assert.match(html,/Fitting and preparation labour, paid to your fitter/);assert.match(html,/£690\.00 to the shop, £540\.00 to your fitter/);assert.match(html,/Preparation included in your quote: <strong>£280\.00<\/strong>/);assert.doesNotMatch(html,/undefined|off your bill/);
});
test('the warehouse picks the materials from stock; the labour and an older single line need no stock',()=>{
 const j=job('Royale Oak Herringbone Laminate'),q={lines:[{key:'prep',label:'Floor preparation materials',price:180,needQty:3,needUnit:'bags'},{key:'prepLabour',label:'Floor preparation labour',price:100}]};
 const needs=plain(Array.from(L.quoteNeeds(j,q)));assert.deepEqual(needs.map(n=>[n.label,n.kind,n.qty,n.unit]),[['Floor preparation materials','pick',3,'bags'],['Floor preparation labour','service',1,'items']]);assert.match(needs[0].sub,/Screed from our stock/);
 const ply=plain(Array.from(L.quoteNeeds(j,{lines:[{key:'prep',label:'Plywood floor preparation materials',price:180,needQty:7,needUnit:'sheets'}]})));assert.deepEqual(ply.map(n=>[n.kind,n.qty,n.unit]),[['pick',7,'sheets']]);assert.match(ply[0].sub,/Plywood sheets/);
 const old=plain(Array.from(L.quoteNeeds(j,{lines:[{key:'prep',label:'Floor preparation',price:280}]})));assert.deepEqual(old.map(n=>[n.label,n.kind]),[['Floor preparation','service']]);
});
