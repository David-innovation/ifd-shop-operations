'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8')),email=require('../lib/quote-email');
const J=x=>JSON.parse(JSON.stringify(x));
const job=(over={})=>({id:'r1',ref:'IFD-77',type:'Fitting',customer:{name:'Mrs Kerr'},rooms:{a:{name:'Lounge',len:5,wid:4,area:20,want:'c',spec:{floor:'flooring',fitting:true}}},brief:{choices:[{k:'c',title:'Heritage Oak 14mm',unit:'packs',type:'Real Wood Flooring',variantId:'v1'}]},...over});

test('RRP comes from Shopify compare-at only when it is above our price; clearance RRP per m² wins for rolls',()=>{
 assert.deepEqual(J(L.rrpOf({price:'71.98',compareAtPrice:'110.74'},{},0)),{pack:110.74,ppm:0});
 assert.deepEqual(J(L.rrpOf({price:'79.03',compareAtPrice:null},{},0)),{pack:0,ppm:0});
 assert.deepEqual(J(L.rrpOf({price:'50',compareAtPrice:'40'},{},0)),{pack:0,ppm:0},'a lower compare-at is ignored');
 assert.deepEqual(J(L.rrpOf({price:'100',compareAtPrice:'150'},{},20)),{pack:150,ppm:30},'per m² follows the same ratio');
 assert.deepEqual(J(L.rrpOf({price:'20'},{clearanceRrp:{value:'24.99'}},14.99)),{pack:0,ppm:24.99});
});

test('flooring and underlay carry an RRP total worked out on the same packs as the price',()=>{
 const j=job(),cat=L.catalogue(j,{},{c:{cov:2,pack:40,rrpPack:60}},{});
 assert.equal(cat.flooring.amount,440);assert.equal(cat.flooring.rrp,660);
 const plain=L.catalogue(job(),{},{c:{cov:2,pack:40}},{});assert.equal(plain.flooring.rrp,0,'no RRP when Shopify has none');
});

test('the saving adds RRP and any discount together, and quotes without RRP are unchanged',()=>{
 const q={lines:[{key:'flooring',label:'Flooring',price:396,full:440,rrp:660},{key:'underlay',label:'Underlay',price:90},{label:'Fitting',price:300},{key:'arrangement',label:'Fitting care package',price:40}]};
 const p=L.quoteParts(q);assert.equal(p.total,826);assert.equal(p.worth,1090);assert.equal(p.saving,264);assert.equal(p.rrpLines,1);assert.equal(p.fitTotal,300);assert.equal(p.shopTotal,526);
 const none=L.quoteParts({lines:[{label:'Flooring',price:440},{label:'Fitting',price:300}]});assert.equal(none.saving,0);assert.equal(none.rrpLines,0);
});

test('the quote email shows the RRP under the product, the saving at the top, and a total at RRP',()=>{
 const j=job(),q={k:'q1',lines:[{key:'flooring',label:'Flooring',price:440,rrp:660},{key:'underlay',label:'Underlay',price:90},{label:'Fitting',price:300},{key:'arrangement',label:'Fitting care package',price:40}]};j.quotes={q1:q};
 const html=email.html({job:j,q,L});
 assert.match(html,/You save £220.00 on RRP/);assert.match(html,/RRP £1,090.00, your price £870.00/);
 assert.match(html,/RRP <del>£660.00<\/del>/);assert.match(html,/Save £220.00/);assert.match(html,/TOTAL AT RRP/);
 assert.match(html,/Fitting care package \(part of your fitting price\)/);assert.doesNotMatch(html,/included in fitting package/);
 const text=L.quoteMessage(j,q,{name:'Innovation Flooring Direct'});assert.match(text,/Flooring: £440.00 \(RRP £660.00\)/);assert.match(text,/You save £220.00\./);
 const plainQ={k:'q2',lines:[{key:'flooring',label:'Flooring',price:440},{label:'Fitting',price:300}]},plainHtml=email.html({job:{...j,quotes:{q2:plainQ}},q:plainQ,L});
 assert.doesNotMatch(plainHtml,/You save|TOTAL AT RRP|RRP <del>/);
});
