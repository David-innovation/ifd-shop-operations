'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'),L=require('../lib/rules').load(source),email=require('../lib/quote-email');
const job={type:'Fitting',status:'open',ref:'ZZ-PREP',customer:{name:'David Test'},brief:{choices:[{k:'hb',title:'Herringbone laminate',unit:'packs'},{k:'straight',title:'Straight laminate',unit:'packs'}]},rooms:{r1:{name:'Living room',want:'hb',len:4,wid:5,area:20,spec:{floor:'flooring',fitting:true}},r2:{name:'Bedroom',want:'straight',len:3,wid:3,area:9,spec:{floor:'flooring',fitting:true}}}};
const q={n:1,lines:[{label:'Flooring',price:500},{label:'Fitting',price:200}],total:700},shop={name:'Innovation Flooring Direct',phone:'01419525200',email:'sales@innovationflooringdirect.com'};
test('herringbone preparation is standard: only the herringbone rooms, charged once, off in a new build or when already done',()=>{
 const e=L.preparationEstimate(job,q);assert.equal(e.area,20);assert.equal(e.screed,280);assert.equal(e.plywood,280);assert.equal(e.screedRate,14);assert.equal(e.plywoodRate,14);assert.equal(e.mandatory,true);assert.equal(e.standard,true);assert.equal(L.preparationEstimate({...job,type:'Quote'},q).screed,280);
 const n=L.preparationNotice(job,q);assert.match(n,/included as standard with every herringbone floor/);assert.match(n,/this comes to £280.00 \(£14.00\/m²\)/);assert.match(n,/must include and confirm it before this quote is sent/);assert.doesNotMatch(n,/off your bill/);assert.match(n,/carried out as part of your fitting/);assert.match(n,/may invalidate/);assert.match(n,/statutory rights/);assert.equal(q.total,700);
 const included=L.preparationNotice(job,{...q,lines:[...q.lines,{key:'prep',label:'Floor preparation',price:280}]});assert.match(included,/Your quote includes £280.00 for preparation/);assert.match(included,/not an additional charge/);assert.doesNotMatch(included,/must include and confirm/);
 /* the price: one preparation line for the herringbone room only, at the screed rate */
 const cat=L.catalogue(job,{},{}),rows=Array.from(L.quoteRows(job,{}));assert.equal(cat.prep.amount,180);assert.match(cat.prep.text,/20(\.00)? m² herringbone × £9\.00/);assert.match(cat.prep.text,/3 bags of screed/);assert.equal(cat.prepLabour.amount,100);assert.match(cat.prepLabour.text,/20(\.00)? m² herringbone × £5\.00/);assert.equal(rows.filter(r=>r.key==='prepLabour').length,1);assert.equal(rows.filter(r=>r.key==='prep').length,1);assert.equal(rows.find(r=>r.key==='prep').must,true);assert.deepEqual(Array.from(L.herringboneRooms(job,{}).names),['Living room']);
 /* off in a new build, and off with one press when the floor is already prepared */
 for(const off of [{...job,newBuild:true},{...job,brief:{...job.brief,newBuild:true}},{...job,noPrep:true}]){assert.equal(L.preparationNotice(off,q),'');assert.equal(L.catalogue(off,{},{}).prep,undefined);assert.equal(Array.from(L.quoteRows(off,{})).some(r=>r.key==='prep'),false);assert.equal(L.herringboneInspection(off).required,false);assert.equal(L.herringboneInspection(off).blocked,false);}
 /* a plank printed to look like herringbone is fitted as a straight plank: no standard preparation */
 const effect={...job,brief:{choices:[{k:'hb',title:'Sand Oak Herringbone Effect Laminate',unit:'packs'},job.brief.choices[1]]}};assert.equal(L.herringboneRooms(effect,{}).area,0);assert.equal(L.catalogue(effect,{},{}).prep,undefined);
 /* a job accepted before this became standard keeps the price it was accepted at, and the old estimate wording */
 const legacy={...job,quotes:{q1:{...q,at:'2026-12-01T10:00:00Z'}},accepted:{at:'2026-12-02T10:00:00Z',q:'q1',total:700}};assert.equal(L.herringboneRooms(legacy,{}).area,0);assert.equal(L.catalogue(legacy,{},{}).prep,undefined);assert.match(L.preparationNotice(legacy,q),/£280.00 for screed or £280.00 for plywood/);assert.equal(L.herringboneInspection(legacy).blocked,true);
 const unknown=L.preparationNotice({...job,rooms:{}},q);assert.match(unknown,/once the areas have been measured/);assert.doesNotMatch(unknown,/£0.00 for screed/);
 assert.equal(L.preparationNotice({...job,type:'Collection'},q),'');assert.equal(L.preparationNotice({...job,brief:{choices:[{k:'hb',title:'Straight laminate',unit:'packs'}]}},q),'');
});
test('customer email, print/acceptance template and booking notes carry the visible cost disclosure, without sizes or duplicate notice',()=>{
 const text=L.quoteMessage(job,q,shop);assert.match(text,/Subfloor preparation\nFloor preparation is included as standard with every herringbone floor\./);assert.equal(L.hasSize(text,job),false);
 const html=email.html({job,q,L,body:text,url:'https://example.invalid/accept'});assert.match(html,/Preparing your floor — costs explained/);assert.equal((html.match(/We work to the highest standards/g)||[]).length,1);assert.ok(html.indexOf('Preparing your floor')<html.indexOf('ACCEPT MY QUOTE'));assert.doesNotMatch(html,/4\s*[x×]\s*5/);
 assert.ok(L.prepNotes(job,shop).some(x=>x.includes('£280.00')));
 for(const m of source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(m[1]);
});


