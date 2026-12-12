'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),S=require('../lib/sales-label');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8')),plain=x=>JSON.parse(JSON.stringify(x)),ranges=require('../lib/supplier-ranges').list();
/* A5 sales labels from stock search: a product's own label from its listing and the owner's prices, and a roll end label
   typed in by the shop. Design chosen by David, 12 Dec 2026. */
const sirius={title:'Sirius Deep Frisé Carpet — Invictus',productType:'Carpet',tags:['associated-weavers','bleach_cleanable','carpet','easy_clean','flooring_type_carpet','invictus']};
test('a label’s name and details come from the product’s own listing',()=>{
 assert.deepEqual(plain(L.labelName('Sirius Deep Frisé Carpet — Invictus')),{name:'Sirius',what:'Deep frisé carpet'});
 assert.deepEqual(plain(L.labelName('Royale Oak 12mm Herringbone Laminate')),{name:'Royale Oak',what:'12 mm herringbone laminate'});
 assert.deepEqual(plain(L.labelName('Apollo Plus Carpet')),{name:'Apollo Plus',what:'Carpet'});assert.deepEqual(plain(L.labelName('Lomond Glue Down LVT · Ash Grey')),{name:'Lomond',what:'Glue down LVT'});
 assert.deepEqual(plain(L.labelName('Orion')),{name:'Orion',what:''});assert.deepEqual(plain(L.labelName('')),{name:'',what:''});
 assert.equal(L.labelWidths([4,3,5,4]),'3, 4 and 5 m wide');assert.equal(L.labelWidths([4]),'4 m wide');assert.equal(L.labelWidths([]),'');
});
test('bleach cleanable leads on a carpet and water protection leads on a floor',()=>{
 assert.deepEqual(plain(L.labelPoints(sirius,12,[3,4,5])),{name:'Sirius',line:'You can clean it with bleach',details:'Deep frisé carpet. 12 colours. 3, 4 and 5 m wide.',carpet:true});
 assert.equal(L.labelPoints({title:'Kingston Twist Carpet',productType:'Carpet',tags:['stain-free','easy_clean']},1,[4]).line,'Stain free');assert.equal(L.labelPoints({title:'Kingston Twist Carpet',productType:'Carpet',tags:['easy_clean']},1,[4]).line,'Easy to clean');
 assert.equal(L.labelPoints({title:'Kingston Twist Carpet',productType:'Carpet',tags:[]},1,[4,5]).line,'','nothing is claimed that the listing does not say');
 assert.deepEqual(plain(L.labelPoints({title:'Riverstone Oak 6.5mm SPC Click Flooring',productType:'SPC',tags:['flooring_type_spc','attached_underlay']},1,[])),{name:'Riverstone Oak',line:'Waterproof floor',details:'6.5 mm SPC click flooring. Underlay already attached.',carpet:false});
 assert.equal(L.labelPoints({title:'Harbour Oak Herringbone',productType:'Laminate',tags:['herringbone waterproof']},1,[]).line,'Waterproof floor');assert.equal(L.labelPoints({title:'Royale Oak 12mm Laminate',productType:'Laminate',tags:['water resistant']},3,[]).line,'Water resistant floor');
 assert.equal(L.labelPoints({title:'Royale Oak 12mm Laminate',productType:'Laminate',tags:['waterproof-accessory']},1,[]).line,'','an accessory’s tag does not make the floor waterproof');
});
test('the price is the product’s own, or the owner’s price list where the listing has none; the RRP only when there is one on file',()=>{
 /* Sirius has no price in the shop listing: the price list gives its stock price and David's retail comparison */
 assert.deepEqual(plain(L.labelPrice({ppm:0,pack:0,cov:0},ranges,sirius.title,'Carpet')),{price:23.43,rrp:39.99,from:'David’s price list: SIRIUS, price from stock'});
 /* a product priced in its own listing uses that, with the listing's own RRP */
 assert.deepEqual(plain(L.labelPrice({ppm:18.5,rrpPpm:27.75},ranges,sirius.title,'Carpet')),{price:18.5,rrp:27.75,from:'The product’s own price'});
 assert.deepEqual(plain(L.labelPrice({pack:40,cov:2,rrpPack:60},[],'Royale Oak','Laminate')),{price:20,rrp:30,from:'The product’s own price'});
 assert.equal(L.labelPrice({ppm:20,rrpPpm:15},[],'X','Carpet').rrp,0,'an RRP below the price is not an RRP');
 /* nothing on file: no price, so no label */
 assert.deepEqual(plain(L.labelPrice({},ranges,'Mystery Twist Carpet','Carpet')),{price:0,rrp:0,from:''});
 /* a carpet is never priced from a floor's entry, and a short stray word does not match */
 const rows=[{name:'ORION',category:'carpet',unit:'m²',sellingPrice:26.6,stockPrice:20.61,comparisonPrice:34.99},{name:'Orion Oak',category:'laminate',unit:'m²',sellingPrice:19.99},{name:'OR',category:'carpet',unit:'m²',sellingPrice:5}];
 assert.equal(L.priceListMatch(rows,'Orion Saxony Carpet','Carpet').name,'ORION');assert.equal(L.priceListMatch(rows,'Orion Oak Laminate 8mm','Laminate').name,'Orion Oak');assert.equal(L.priceListMatch(rows,'Orionis Carpet','Carpet'),null);
 assert.equal(L.labelPrice({},rows,'Orion Oak Laminate 8mm','Laminate').rrp,0);
});
test('the product label: price against RRP, the saving, and three rooms; or the price alone with no RRP',()=>{
 const d=S.read({kind:'product',name:'Sirius',line:'Thick, warm and you can clean it with bleach',details:'Deep frisé carpet with an 18 mm pile.',price:'23.43',rrp:'39.99'});
 assert.equal(d.save,16.56);assert.equal(d.pct,41);assert.deepEqual(d.rooms.map(r=>[r.n,r.rrp,r.ours,r.save]),[['Bedroom',479.88,281.16,198.72],['Living room',799.8,468.6,331.2],['Whole upstairs',1999.5,1171.5,828]]);
 const html=S.render({kind:'product',name:'Sirius',line:'Thick, warm and you can clean it with bleach',details:'Deep frisé carpet with an 18 mm pile.',price:'23.43',rrp:'39.99'});
 for(const want of [/<title>Sales label · Sirius<\/title>/,/Thick, warm and you can clean it with bleach/,/RRP <span class="strike">£39\.99<\/span> per m²/,/£23<span[^>]*>\.43<\/span>/,/You save/,/£16\.56/,/What that saves in your home/,/Save £828\.00/,/size:A5 portrait/,/Print the label/,/Innovation Flooring Direct/])assert.match(html,want);
 const none=S.render({kind:'product',name:'Riverstone Oak',line:'Waterproof floor',price:'24.99'});assert.match(none,/Our price/);assert.match(none,/What it costs in your home/);assert.match(none,/£499\.80/);assert.doesNotMatch(none,/RRP|You save|Save £/);
 assert.equal(S.read({kind:'product',name:'X',price:20,rrp:15}).rrp,0,'an RRP that is not above the price is left off');
 /* what is typed is only ever text on the label */
 const odd=S.render({kind:'product',name:'<script>alert(1)</script>',line:'"quoted" & <b>bold</b>',price:10});assert.doesNotMatch(odd,/<script>alert|<b>bold/);assert.match(odd,/&quot;quoted&quot; &amp;/);
 assert.throws(()=>S.read({kind:'product',name:'',price:10}),e=>e.code==='sales_label'&&/name/.test(e.message));assert.throws(()=>S.read({kind:'product',name:'X',price:0}),e=>/no price/.test(e.message));
});
test('the roll end label: the piece, its size, its RRP and its price now',()=>{
 const d=S.read({kind:'rollend',name:'Sirius',colour:'Linen',len:'2.3',wid:'4',rrp:'367.90',price:'150'});
 assert.deepEqual(d,{kind:'rollend',name:'Sirius',colour:'Linen',len:2.3,wid:4,area:9.2,price:150,rrp:367.9,save:217.9,pct:59});
 const html=S.render({kind:'rollend',name:'Sirius',colour:'Linen',len:'2.3',wid:'4',rrp:'£367.90',price:'150'});
 for(const want of [/<title>Roll end label · Sirius<\/title>/,/Roll end/,/Sirius, Linen/,/One piece only\. Take it away today\./,/2\.30 m × 4\.00 m/,/9\.20/,/RRP <span class="strike">£367\.90<\/span>/,/£150<span[^>]*>\.00<\/span>/,/for the whole piece/,/That is £16\.30 a square metre/,/£217\.90/,/59% off/,/Sold as seen/])assert.match(html,want);
 for(const bad of [{rrp:100,price:150},{rrp:150,price:150},{len:0},{wid:9},{price:0},{name:''}])assert.throws(()=>S.read({kind:'rollend',name:'Sirius',len:2.3,wid:4,rrp:367.9,price:150,...bad}),e=>e.code==='sales_label');
});
