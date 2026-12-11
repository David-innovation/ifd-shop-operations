'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store'),R=require('../lib/sale-booked');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* The customer said yes. Two things are asked of them, lifting the old floor and moving furniture, and the price follows
   the answers. The moment the sale is saved they get an email and a wee text. */
const plain=x=>JSON.parse(JSON.stringify(x));
const room=(n,len,wid,spec={})=>({n,name:'Room '+n,len,wid,area:len*wid,want:'c',status:'verified',spec:Object.assign({floor:'flooring',fitting:true},spec)});
const quoted=(lines,over={})=>({status:'open',type:'Fitting',ref:'M-SALE1',customer:{name:'Mrs Campbell',email:'customer@example.test',phone:'07700900123'},brief:{choices:[{k:'c',title:'Royale Oak Laminate',unit:'packs',variantId:'gid://shopify/ProductVariant/701'}]},
 rooms:{r0:room(1,4,3),r1:room(2,4,2)},lines:{},quotes:{q1:Object.assign({at:'2026-12-11T18:00:00Z',n:1,byName:'Libby',lines},over)}});
test('nothing changes when the answers match the quote',()=>{
 const j=quoted([{key:'flooring',label:'Flooring',price:400},{key:'fitting',label:'Fitting',price:200},{key:'uplift',label:'Uplift and disposal',price:80}]),q=L.quoteOf(j);
 assert.deepEqual(plain(L.saleAsked(q)),{uplift:true,furniture:false});
 const out=L.saleAnswers(j,q,{uplift:true,furniture:false});assert.equal(out.changed,false);assert.equal(out.quote,null);assert.equal(out.rooms,null);
 assert.equal(L.saleAnswers(j,q,null).changed,false);
});
test('yes to lifting the old floor and moving furniture adds each at the quote’s own rates and marks every fitted room',()=>{
 const j=quoted([{key:'flooring',label:'Flooring',price:400},{key:'fitting',label:'Fitting',price:200}]),q=L.quoteOf(j);
 const out=L.saleAnswers(j,q,{uplift:true,furniture:true});assert.equal(out.changed,true);assert.deepEqual(plain(out.problems),[]);
 assert.deepEqual(plain(out.added.map(x=>[x.key,x.label,x.price])),[['uplift','Uplift and disposal',80],['furniture','Moving furniture',60]]);   /* 20 m² at £1.50 + £2.50; two rooms at £30 */
 assert.equal(out.quote.total,740);assert.equal(out.quote.n,2);assert.equal(out.quote.atSale,true);assert.equal(out.quote.k,undefined);
 assert.equal(Object.values(out.rooms).every(r=>r.spec.old===true&&r.spec.uplift===true&&r.spec.furniture===true),true);
 assert.equal(j.rooms.r0.spec.uplift,undefined,'the job itself is not touched until it is saved');assert.equal(q.lines.length,2);
 const custom=L.saleAnswers(j,Object.assign({},q,{rates:{uplift:2,disposal:3,furniture:25}}),{uplift:true,furniture:true});assert.deepEqual(plain(custom.added.map(x=>x.price)),[100,50],'priced from the rates saved with the quote');
});
test('no takes the line off, the rooms follow, and the customer is left to lift the old floor',()=>{
 const j=quoted([{key:'flooring',label:'Flooring',price:400},{key:'fitting',label:'Fitting',price:200},{key:'uplift',label:'Uplift and disposal',price:80},{key:'furniture',label:'Moving furniture',price:60}]);
 Object.values(j.rooms).forEach(r=>Object.assign(r.spec,{old:true,uplift:true,furniture:true}));j.rooms.r0.responsibility={furniture:'team',uplift:'team',disposal:'team',note:''};
 const q=L.quoteOf(j),out=L.saleAnswers(j,q,{uplift:false,furniture:true});
 assert.equal(out.changed,true);assert.deepEqual(plain(out.removed),[{key:'uplift',label:'Uplift and disposal',price:80}]);assert.deepEqual(plain(out.added),[]);assert.equal(out.quote.total,660);
 assert.equal(out.rooms.r0.spec.old,true);assert.equal(out.rooms.r0.spec.uplift,false);assert.equal(out.rooms.r0.spec.furniture,true);
 assert.deepEqual(plain(out.rooms.r0.responsibility),{furniture:'team',uplift:'customer',disposal:'customer',note:''});
 assert.deepEqual(plain(L.pricingOf(Object.assign({},j,{rooms:out.rooms})).oldLeft),['Room 1','Room 2']);
});
test('a discount, the pack record and the room breakdown all stay in step with the new price',()=>{
 const j=quoted([{key:'flooring',label:'Flooring',price:360,full:400},{key:'fitting',label:'Fitting',price:200}],{discount:{pct:10,amount:40},areas:[{name:'Room 1',total:336,lines:[{label:'Flooring',amount:216},{label:'Fitting',amount:120}]},{name:'Room 2',total:224,lines:[{label:'Flooring',amount:144},{label:'Fitting',amount:80}]}]});
 j.quotes.q1.packs={groups:[{choice:'c',packs:12}],problems:[],signature:L.packSignature(j)};
 const q=L.quoteOf(j),out=L.saleAnswers(j,q,{uplift:true,furniture:false}),nq=out.quote,line=nq.lines.find(l=>l.key==='uplift');
 assert.equal(line.price,72);assert.equal(line.full,80,'the shop’s discount carries onto the added line');assert.deepEqual(plain(nq.discount),{pct:10,amount:48});assert.equal(nq.total,632);
 assert.equal(nq.packs.signature,L.packSignature(Object.assign({},j,{rooms:out.rooms})),'the saved pack record matches the rooms as answered');assert.notEqual(nq.packs.signature,q.packs.signature);assert.deepEqual(nq.packs.groups,q.packs.groups);
 assert.deepEqual(plain(nq.areas.at(-1)),{name:'Additional agreed services',total:72,lines:[{label:'Uplift and disposal',amount:72,detail:''}]});assert.equal(nq.areas.length,3);
 assert.equal(JSON.stringify(L.supplyPlan(Object.assign({},j,{rooms:out.rooms}))),JSON.stringify(L.supplyPlan(j)),'the cutting plan does not move');
});
test('a supply-only room is left alone, and a job with nothing to price from says so',()=>{
 const j=quoted([{key:'flooring',label:'Flooring',price:400}]);j.rooms.r1.spec.fitting=false;
 const out=L.saleAnswers(j,L.quoteOf(j),{uplift:true,furniture:true});assert.deepEqual(plain(out.added.map(x=>x.price)),[48,30]);assert.equal(out.rooms.r1.spec.uplift,undefined);
 const bare=quoted([{label:'Flooring',price:400}]);bare.rooms={};const none=L.saleAnswers(bare,L.quoteOf(bare),{uplift:true,furniture:false});
 assert.equal(none.changed,false);assert.equal(none.quote,null);assert.match(none.problems.join(' '),/nothing to price .* from\. Review the quote/);
});

const NOW='2026-12-11T21:45:00Z';
const sold=(over={})=>Object.assign({status:'open',type:'Fitting',ref:'M-SALE2',fitter:'Tess',date:'2026-12-18',total:751.96,fitterDue:200,customer:{name:'Mrs Campbell',email:'customer@example.test',phone:'07700900123'},rooms:{},lines:{},quotes:{q1:{at:NOW,n:1,lines:[{label:'Flooring',price:551.96},{label:'Fitting',price:200}]}},accepted:{at:NOW,q:'q1',total:751.96,type:'Fitting',byName:'Libby'}},over);
function setup(time=NOW,testOnly=false){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-sale-booked-')),sent=[],texts=[];let clock=Date.parse(time),mode='ok';
 const options={env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>clock,mailer:{ready:true,send:async m=>{await new Promise(r=>setTimeout(r,5));if(mode!=='ok')throw Object.assign(Error('provider '+mode),{unsure:mode==='unsure'});sent.push(m);return {ref:'email'+sent.length};}},texter:{ready:true,send:async(to,body)=>{texts.push({to,body});return {ref:'sms'+texts.length};}},log:()=>{},pollMs:3600000};
 const app=create(options);app.store.setDoc(docPath('settings/main'),{msgs:{testOnly,allow:testOnly?['david@innovationflooringdirect.com']:[]}});
 return {app,sent,texts,job:id=>app.store.getDoc('jobs/'+id).data,setTime:s=>clock=Date.parse(s),mode:s=>mode=s,cleanup:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('saving a sale emails the customer straight away, once, with the day, the total and the fitter’s part, then texts them to check their junk folder',async()=>{
 const f=setup();try{
  f.app.store.setDoc(docPath('jobs/a'),sold());await f.app.commands.saleBooked('a');
  assert.equal(f.sent.length,1);const m=f.sent[0];assert.equal(m.to,'customer@example.test');assert.equal(m.subject,'Your order is booked in · M-SALE2');
  assert.match(m.text,/Hello Mrs Campbell,/);assert.match(m.text,/It is booked in\.\nReference: M-SALE2/);assert.match(m.text,/Your fitting is booked for Friday,? 18 December 2026\. Your fitter will text you an arrival time before the day\./);
  assert.match(m.text,/£751\.96\. £200\.00 of this is the fitting, paid to your fitter when the job is finished\./);assert.match(m.text,/Please check your fitting before paying/,'a fitting keeps the notice about paying the fitter');
  assert.match(m.html,/YOUR ORDER IS BOOKED IN|Your order is booked in/);assert.match(m.html,/M-SALE2/);assert.match(m.html,/Please check your fitting before paying/);assert.doesNotMatch(m.html+m.text,/undefined|\bnull\b|NaN|—/);
  assert.doesNotMatch(m.text,/\d(\.\d+)?\s?m²|\bm2\b|supplier|stock|pack/i,'no sizes, stock or supplier detail');
  assert.equal(f.texts.length,1);assert.equal(f.texts[0].body,'Hi Mrs Campbell, your order is booked in. Fitting Fri 18 Dec. We have emailed the details. Please check your inbox and junk folder. Innovation Flooring Direct');assert.ok(f.texts[0].body.length<=160);
  await f.app.commands.saleBooked('a');await f.app.commands.poll();assert.equal(f.sent.length,1,'once per sale');assert.equal(f.texts.length,1);assert.equal(f.job('a').saleBookedIssue||'','');
 }finally{f.cleanup();}
});
test('no day yet, delivery and collection each say the right thing; an old sale, a practice run and test mode send nothing',async()=>{
 const f=setup();try{
  const text=j=>R.text(j,Date.parse(NOW));
  assert.match(text(sold({date:''})),/We will be in touch to book your fitting day as soon as your flooring has its arrival date\./);
  assert.match(text(sold({type:'Delivery',fitterDue:0,date:'2026-12-16'})),/Your delivery\nYour delivery is booked for Wednesday,? 16 December 2026\./);
  const coll=text(sold({type:'Collection',fitterDue:0,date:''}));assert.match(coll,/ready to collect from the shop at 2 South Elgin Place, Clydebank G81 1XP/);assert.match(coll,/Your order total\n£751\.96\./);assert.doesNotMatch(coll,/fitter/);
  assert.equal(R.sms(sold({date:'',customer:{name:'Mrs Montgomery-Featherstonehaugh'}}),Date.parse(NOW)),'Hi, your order is booked in. We have emailed the details. Please check your inbox and junk folder. Innovation Flooring Direct');
  assert.match(R.html(text(sold({type:'Collection',fitterDue:0,date:''}))),/Collecting your order/);
  f.app.store.setDoc(docPath('jobs/old'),sold({accepted:{at:'2026-12-10T09:00:00Z',q:'q1',total:751.96,type:'Fitting'}}));
  f.app.store.setDoc(docPath('jobs/practice'),sold({accepted:{at:NOW,q:'q1',total:751.96,type:'Fitting',practice:true}}));
  f.app.store.setDoc(docPath('jobs/zz'),sold({ref:'ZZ-TEST',customer:{name:'ZZ TEST customer',email:'customer@example.test'}}));
  f.app.store.setDoc(docPath('jobs/noemail'),sold({customer:{name:'Mr Hill',phone:'07700900124'}}));
  f.app.store.setDoc(docPath('jobs/closed'),sold({status:'done'}));
  await f.app.commands.poll();assert.equal(f.sent.length,0);assert.equal(f.texts.length,0);
 }finally{f.cleanup();}
 const t=setup(NOW,true);try{t.app.store.setDoc(docPath('jobs/a'),sold());await t.app.commands.saleBooked('a');assert.equal(t.sent.length,0);assert.equal(t.job('a').saleBookedIssue||'','','test mode is not a fault to chase');}finally{t.cleanup();}
});
test('an email that fails is flagged for the shop and no text follows it',async()=>{
 const f=setup();try{f.mode('fail');f.app.store.setDoc(docPath('jobs/a'),sold());await f.app.commands.saleBooked('a');
  assert.equal(f.sent.length,0);assert.equal(f.texts.length,0);assert.match(f.job('a').saleBookedIssue,/order booked-in email (failed|may not have gone)/);
 }finally{f.cleanup();}
});
test('the junk-folder text goes with the first email only: not again on the same job, and not on another job for the same mobile',async()=>{
 const f=setup();try{
  /* the measure was booked first, so that email carried the text */
  const measured=sold({pre:{v1:{n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-15',at:NOW}}});delete measured.accepted;
  f.app.store.setDoc(docPath('jobs/a'),measured);await f.app.commands.measureBooked('a');assert.equal(f.sent.length,1);assert.equal(f.texts.length,1);assert.match(f.texts[0].body,/junk folder/);
  f.app.store.updateDoc(docPath('jobs/a'),{accepted:{at:NOW,q:'q1',total:751.96,type:'Fitting'}});await f.app.commands.saleBooked('a');
  assert.equal(f.sent.length,2,'the order email still goes');assert.equal(f.texts.length,1,'no second junk-folder text on the same job');
  f.app.store.setDoc(docPath('jobs/b'),sold({ref:'M-SALE3',customer:{name:'Mrs Campbell',email:'customer@example.test',phone:'07700 900123'}}));await f.app.commands.saleBooked('b');
  assert.equal(f.sent.length,3);assert.equal(f.texts.length,1,'a returning customer on the same mobile is not texted again');
  f.app.store.setDoc(docPath('jobs/c'),sold({ref:'M-SALE4',customer:{name:'Mr Hill',email:'hill@example.test',phone:'07700900999'}}));await f.app.commands.saleBooked('c');
  assert.equal(f.sent.length,4);assert.equal(f.texts.length,2,'a new customer gets theirs');
 }finally{f.cleanup();}
});
