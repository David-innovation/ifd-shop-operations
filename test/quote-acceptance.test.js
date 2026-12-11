'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../server'),{docPath}=require('../lib/store'),template=require('../lib/quote-email');
async function boot(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-quote-')),sent=[],delivery={error:null,attempts:0},clock={t:Date.parse('2026-11-12T18:00:00Z')};
 const app=create({env:{DATA_DIR:dir,INSECURE_COOKIES:'1',SESSION_PEPPER:'test',PUBLIC_URL:'https://quotes.example.test'},now:()=>clock.t,mailer:{ready:true,from:'sales@innovationflooringdirect.com',send:async m=>{if(m.to==='admin@innovationflooringdirect.com'){delivery.attempts++;if(delivery.error)throw delivery.error;}sent.push(m);return {ref:'test-mail'};}},log:()=>{},pollMs:3600000});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const job={status:'open',type:'Quote',diary:false,ref:'TEST-QUOTE',customer:{name:'David <script> & Test',email:'customer@example.test'},quotes:{q1:{at:'2026-11-12T18:00:00Z',n:1,lines:[{label:'Velvet Dreams carpet',price:1029.60},{label:'Underlay',price:204.56},{label:'Gripper',price:56},{label:'Door bars',price:39.96},{label:'Fitting',price:181.55}]}}};
 app.store.setDoc(docPath('settings/main'),{msgs:{testOnly:true,allow:['customer@example.test']}});app.store.setDoc(docPath('jobs/trial'),job);
 const send=async(key='quote_send_1')=>app.commands.run('msg.send',{jobId:'trial',key,kind:'quote',channel:'email',rev:'q1',subject:'TEST quote',to:'customer@example.test',body:'Hello David\nSubfloor inspection\nOld flooring prevented inspection. Additional preparation must be agreed.\nTo go ahead, reply.',byName:'TEST'},{id:'owner',role:'owner'});
 return {app,sent,delivery,clock,base,job,send,get:()=>app.store.getDoc('jobs/trial').data,close(){app.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('accepted quote queues one shop email, survives failures and leaves stock payment and booking unchanged',async()=>{
 const s=await boot();try{
  s.app.store.updateDoc(docPath('settings/main'),{msgs:{allow:['customer@example.test','admin@innovationflooringdirect.com']}});
  const sent=await s.send(),route=new URL(sent.msg.acceptUrl).pathname;
  for(let i=0;i<2;i++)await fetch(s.base+route,{method:'POST',body:'confirm=yes',redirect:'manual'});
  assert.equal(Object.keys(s.get().acceptanceNotifications).length,1);
  await Promise.all([s.app.commands.poll(),s.app.commands.poll()]);await s.app.commands.poll();
  const notices=s.sent.filter(m=>m.to==='admin@innovationflooringdirect.com');assert.equal(notices.length,1);assert.match(notices[0].subject,/Quote accepted/);assert.match(notices[0].text,/£1,511.67/);assert.match(notices[0].html,/Quote accepted/);assert.doesNotMatch(notices[0].html,/<script>/);assert.doesNotMatch(notices[0].text,/Please only pay your fitter/);
  const r=await s.app.commands.run('acceptance.notify',{jobId:'trial'},{id:'owner',role:'owner'});assert.equal(r.duplicate,true);assert.equal(s.sent.length,2);
  assert.equal(s.get().customerAcceptance.pending,true);assert.equal(s.get().diary,false);assert.equal(s.get().pay,undefined);assert.equal(s.get().lines,undefined);
  await assert.rejects(s.app.commands.run('acceptance.notify',{jobId:'trial'},{id:'f',role:'fitter'}),e=>e.status===403);
 }finally{s.close();}
});
test('shop acceptance mail failure is retained and uncertain delivery cannot be blindly retried',async()=>{
 for(const unsure of [false,true]){const s=await boot();try{
  s.app.store.updateDoc(docPath('settings/main'),{msgs:{allow:['customer@example.test','admin@innovationflooringdirect.com']}});
  const quote=await s.send();await fetch(s.base+new URL(quote.msg.acceptUrl).pathname,{method:'POST',body:'confirm=yes',redirect:'manual'});
  s.delivery.error=Object.assign(new Error('Simulated delivery problem'),{unsure});await s.app.commands.poll();await s.app.commands.poll();assert.equal(s.delivery.attempts,1);
  const [mk,m]=Object.entries(s.get().msgs).find(([,m])=>m.to==='admin@innovationflooringdirect.com');assert.equal(m.state,unsure?'unsure':'failed');assert.equal(s.get().customerAcceptance.pending,true);
  s.delivery.error=null;
  if(unsure)await assert.rejects(s.app.commands.run('msg.retry',{jobId:'trial',mk},{id:'owner',role:'owner'}),e=>e.code==='unsure_first');
  else{const r=await s.app.commands.run('msg.retry',{jobId:'trial',mk},{id:'owner',role:'owner'});assert.equal(r.ok,true);assert.equal(s.delivery.attempts,2);await s.app.commands.poll();assert.equal(s.delivery.attempts,2);}
 }finally{s.close();}}
});
test('shop fees reach the actual outbound email and VAT invoice while fitter payment remains unchanged',async()=>{
 const s=await boot();try{
  const lines=[{label:'Flooring',price:300},{label:'Fitting',price:200},{key:'arrangement',label:'Fitting arrangement & support',price:30},{key:'delivery',label:'Delivery',price:25}];
  s.app.store.updateDoc(docPath('jobs/trial'),{type:'Fitting',customer:{address:'1 Example Street',postcode:'G81 1DX'},quotes:{q1:{lines,charges:{version:1,orderType:'Fitting'}}}});
  await s.send();assert.match(s.sent[0].html,/already part of the fitting price in your quote/);assert.match(s.sent[0].html,/Your fitting care package/);assert.match(s.sent[0].html,/£355.00/);assert.match(s.sent[0].html,/£200.00/);assert.match(s.sent[0].html,/£555.00/);
  const user={id:'owner',role:'owner'};
  assert.throws(()=>s.app.commands.guardJobWrite(docPath('jobs/trial'),{type:'Collection',accepted:{q:'q1'}},false,user),e=>e.code==='quote_order_type');
  s.app.store.updateDoc(docPath('jobs/trial'),{accepted:{q:'q1'},total:555,fitterDue:200});
  const r=await s.app.commands.run('invoice.create',{jobId:'trial',supplyDate:'2026-11-12',dueDate:'2026-11-12'},user);assert.equal(r.invoice.total,355);assert.equal(r.invoice.fitterDue,200);
  const fee=r.invoice.lines.find(l=>/arrangement/.test(l.description));assert.equal(fee.gross,30);assert.equal(fee.net,25);assert.equal(fee.vat,5);assert.equal(r.invoice.lines.find(l=>l.description==='Delivery').gross,25);const rendered=require('../lib/invoice').html(r.invoice,s.get(),s.app.rules),plain=require('../lib/invoice').text(r.invoice,s.get(),s.app.rules);assert.doesNotMatch(rendered,/How your fitting price is split/);assert.match(rendered,/£200.00/);assert.match(rendered,/Your fitting care package/);assert.match(rendered,/paid directly to your fitter/);assert.match(plain,/Your fitting care package\n[^\n]*isn’t an extra charge/);assert.equal(r.invoice.total,355);
 }finally{s.close();}
});
test('isolated live fee acceptance is idempotent and exposes unchanged fitter payment',async()=>{
 const s=await boot();try{
  const id='cmwggd6hcrsm6ke',d=docPath('jobs/'+id),lines=[{label:'Flooring',price:242.16},{label:'Underlay',price:90},{label:'Beading',price:40},{label:'Plywood floor preparation',price:280},{label:'Fitting',price:440},{key:'arrangement',label:'Fitting arrangement & support',price:30},{key:'delivery',label:'Delivery',price:25}];
  s.app.store.setDoc(d,{test:true,status:'open',type:'Fitting',customer:{name:'ZZ TEST David — herringbone preparation'},quotes:{q3:{n:3,at:'2026-11-14',lines,charges:{version:1,orderType:'Fitting'}}}});
  await assert.rejects(s.app.commands.run('trial.fees.accept',{jobId:id},{id:'f',role:'fitter'}),e=>e.status===403);
  const a=await s.app.commands.run('trial.fees.accept',{jobId:id},{id:'owner',role:'owner'}),saved=s.app.store.getDoc(d.path).data;
  assert.equal(a.shopTotal,707.16);assert.equal(a.fitterDue,440);assert.equal(a.total,1147.16);
  const b=await s.app.commands.run('trial.fees.accept',{jobId:id},{id:'owner',role:'owner'});assert.equal(b.duplicate,true);assert.deepEqual(s.app.store.getDoc(d.path).data,saved);
  assert.equal(saved.pay,undefined);assert.equal(saved.drafts,undefined);assert.equal(saved.diary,false);assert.equal(Object.values(saved.lines).filter(l=>/arrangement/.test(l.title)).length,1);assert.equal(Object.values(saved.lines).filter(l=>l.title==='Delivery').length,1);assert.equal(s.app.rules.fitterDue(saved),440);assert.equal(s.app.rules.shopTotal(saved),707.16);
 }finally{s.close();}
});
test('actual outbound herringbone HTML carries the standard preparation through the privacy-safe message snapshot',async()=>{
 const s=await boot();try{
  s.app.store.updateDoc(docPath('jobs/trial'),{type:'Fitting',brief:{choices:[{k:'hb',title:'Herringbone laminate',unit:'packs'}]},rooms:{r:{name:'Living room',want:'hb',len:4,wid:5,area:20,spec:{floor:'flooring',fitting:true}}}});
  /* a herringbone quote cannot go out without its preparation */
  await assert.rejects(s.send('quote_send_noprep'),e=>e.code==='preparation_required'&&/included as standard with herringbone/.test(e.message));assert.equal(s.sent.length,0);
  const old=s.get().quotes.q1;s.app.store.updateDoc(docPath('jobs/trial'),{quotes:{q1:{lines:[...old.lines,{key:'prep',label:'Floor preparation',price:280}]}}});
  await s.send();const m=s.sent[0];assert.match(m.html,/Floor preparation is included as standard with herringbone/);assert.match(m.html,/Preparation included in your quote: <strong>£280.00<\/strong>/);assert.doesNotMatch(m.html+m.text,/comes off your bill|off your bill/);assert.doesNotMatch(m.html,/Only payable if preparation is required|undefined/);assert.match(m.text,/£280.00/);assert.match(m.text,/included as standard with every herringbone floor/);assert.ok(m.html.indexOf('included as standard with herringbone')<m.html.indexOf('ACCEPT MY QUOTE'));
  const saved=Object.values(s.get().msgs)[0].quoteEmail;assert.equal(saved.job.rooms,undefined);assert.equal(saved.preparation.estimate.screed,280);
 }finally{s.close();}
});
test('branded quote uses saved figures, acceptance GET is read-only, POST is explicit and idempotent without stock/payment/diary mutations',async()=>{
 const s=await boot();try{
  const sent=await s.send();assert.equal(sent.ok,true);const m=s.sent[0];assert.match(m.html,/Your home\. Our expertise/);assert.match(m.html,/£1,330\.12/);assert.match(m.html,/£181\.55/);assert.match(m.html,/£1,511\.67/);assert.match(m.html,/Old flooring prevented inspection/);assert.doesNotMatch(m.html,/<script>/);assert.match(m.html,/ACCEPT MY QUOTE/);assert.match(m.html,/Please check your fitting before paying/);assert.match(m.text,/Only pay your fitter once every item is finished/);
  const link=sent.msg.acceptUrl,route=new URL(link).pathname;assert.match(m.text,new RegExp(route));const before=s.get();
  for(let i=0;i<2;i++){const r=await fetch(s.base+route);assert.equal(r.status,200);assert.match(await r.text(),/CONFIRM ACCEPTANCE/);}assert.deepEqual(s.get(),before,'scanners do not accept');
  assert.equal((await fetch(s.base+route,{method:'POST',headers:{origin:'https://other.test'},body:'confirm=yes'})).status,403);
  assert.equal((await fetch(s.base+route,{method:'POST',headers:{origin:s.base},body:''})).status,400);
  for(let i=0;i<2;i++)assert.equal((await fetch(s.base+route,{method:'POST',headers:{origin:s.base,'content-type':'application/x-www-form-urlencoded'},body:'confirm=yes',redirect:'manual'})).status,303);
  const j=s.get();assert.equal(j.customerAcceptance.total,1511.67);assert.equal(j.customerAcceptance.pending,true);assert.equal(j.diary,false);assert.equal(j.pay,undefined);assert.equal(j.lines,undefined);assert.equal(j.accepted,undefined);assert.equal(Object.keys(j.chase).length,1);assert.equal(s.app.rules.quoteWait(j,'2026-11-12').state,'yes');
  {const after=await (await fetch(s.base+route)).text();assert.match(after,/QUOTE ACCEPTED/);assert.match(after,/Thank you\. The shop has been notified\./);assert.match(after,/One of our team will be in touch soon with your fitting dates\./);assert.match(after,/Nothing has been charged/);assert.ok(after.indexOf('id="acceptedNotice"')<after.indexOf('Hello '),'the message comes before anything else on the page');assert.doesNotMatch(after,/CONFIRM ACCEPTANCE|undefined/);};assert.deepEqual(j.quotes,before.quotes);
  const second=await s.send('quote_send_1');assert.equal(second.duplicate,true);assert.equal(s.sent.length,1);
 }finally{s.close();}
});
test('invalid, expired, revised and cancelled quote links cannot accept; supply-only totals and HTML escape correctly',async()=>{
 const s=await boot();try{
  const sent=await s.send(),route=new URL(sent.msg.acceptUrl).pathname;
  assert.equal((await fetch(s.base+'/quote/not-a-token')).status,404);
  s.app.store.updateDoc(docPath('jobs/trial'),{quotes:{q1:{lines:[{label:'Changed',price:10}]}}});assert.equal((await fetch(s.base+route)).status,409);
  s.app.store.setDoc(docPath('jobs/trial'),s.job);s.clock.t+=31*86400000;assert.equal((await fetch(s.base+route)).status,410);s.clock.t-=31*86400000;
  s.app.store.updateDoc(docPath('jobs/trial'),{status:'cancelled'});assert.equal((await fetch(s.base+route)).status,409);
  const html=template.html({job:{ref:'SAFE',customer:{name:'<script>'}},q:{lines:[{label:'Floor <img>',price:20}]},L:s.app.rules,url:'https://example.test/?a="'});assert.match(html,/&lt;img&gt;/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/Fitting — paid separately/);assert.match(html,/£20.00/);
 }finally{s.close();}
});
test('invoices retain one number, extract inclusive VAT, exclude fitter money and send the branded document without stock changes',async()=>{
 const s=await boot();try{
  const d=docPath('jobs/trial');s.app.store.updateDoc(d,{type:'Fitting',customer:{address:'1 Example Street',postcode:'G81 1DX'},accepted:{q:'q1'},total:1511.67,fitterDue:181.55,pay:{p:{amount:1000,kind:'payment'}}});
  const b={jobId:'trial',supplyDate:'2026-11-12',dueDate:'2026-11-12'},user={id:'owner',role:'owner'};
  const a=await s.app.commands.run('invoice.create',b,user),again=await s.app.commands.run('invoice.create',b,user);assert.equal(a.invoice.number,again.invoice.number);assert.equal(again.duplicate,true);assert.equal(a.invoice.total,1330.12);assert.equal(Math.round((a.invoice.net+a.invoice.vat)*100),133012);assert.equal(a.invoice.company.vat,'450384503');assert.equal(a.invoice.lines.length,4);assert.ok(!a.invoice.lines.some(l=>/fitting/i.test(l.description)));
  const r=await s.app.commands.run('msg.send',{jobId:'trial',kind:'invoice',key:'invoice_test_1',to:'customer@example.test',byName:'Test'},user);assert.equal(r.ok,true);const m=s.sent[0];assert.match(m.html,/YOUR VAT INVOICE/);assert.match(m.html,/Please check your fitting before paying/);assert.match(m.html,/£330.12/);assert.match(m.html,/GB450384503/);assert.doesNotMatch(m.html,/ACCEPT MY QUOTE/);assert.match(m.text,/Fitting of £181.55 is excluded/);assert.equal(s.get().diary,false);assert.equal(s.get().lines,undefined);
  s.app.store.updateDoc(d,{quotes:{q1:{lines:[{label:'Changed price',price:10}]}},total:191.55});await assert.rejects(s.app.commands.run('invoice.create',b,user),e=>e.code==='invoice_review');await assert.rejects(s.app.commands.run('msg.send',{jobId:'trial',kind:'invoice',key:'invoice_test_2',to:'customer@example.test',byName:'Test'},user),e=>e.code==='invoice_review');
 }finally{s.close();}
});

test('quote email includes saved room prices and products without exposing measurements',()=>{const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8')),q={n:1,lines:[{label:'Flooring',price:446.77},{label:'Underlay',price:153},{label:'Beading',price:60},{label:'Fitting',price:250}],areas:[{name:'Living room',total:504.17,lines:[{label:'Flooring',amount:219.17,detail:'StepClick Devine Oak'},{label:'Underlay',amount:90,detail:'Foam'},{label:'Beading',amount:35},{label:'Fitting',amount:160}]},{name:'Bedroom',total:405.6,lines:[{label:'Flooring',amount:227.6,detail:'Graphite Timber'},{label:'Underlay',amount:63,detail:'Fibreboard'},{label:'Beading',amount:25},{label:'Fitting',amount:90,shared:true}]}]};const html=template.html({job:{ref:'TEST',source:'catalogue',customer:{name:'David'}},q,L});for(const text of ['Living room','Bedroom','StepClick Devine Oak','Graphite Timber','Foam','Fibreboard','£504.17','£405.60','£909.77'])assert.ok(html.includes(text),text);assert.ok(!html.includes('4.00 × 4.00'));});

test('engineered gold explanation survives email snapshot; glue is shop material at eleven',async()=>{const s=await boot();try{const L=require('../lib/rules').load(fs.readFileSync(require('node:path').join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));const rooms={r1:{name:'Living room',len:5,wid:4,area:20,want:'wood',spec:{floor:'flooring',fitting:true}}},brief={choices:[{k:'wood',title:'Canopy engineered wood',type:'Engineered wood',unit:'packs'}]};const q={...s.job.quotes.q1,lines:[{key:'goods',label:'Engineered wood flooring',price:1000},{key:'glue',label:'Full-spread glue',price:220,needQty:20,needUnit:'m²'},{key:'prep',label:'Floor preparation',price:280},{key:'fitting',label:'Fitting',price:440}]};s.app.store.updateDoc(docPath('jobs/trial'),{rooms,brief,quotes:{q1:q}});await s.send();const mail=s.sent.find(m=>m.to==='customer@example.test');assert.match(mail.html,/Premium engineered wood fitting/);assert.equal(L.priceList({}).glue,11);assert.equal(L.priceList({}).lvtGlue,5);assert.equal(L.quoteParts(q).fitTotal,440);assert.equal(L.quoteParts(q).shopTotal,1500);const job={rooms,brief};const need=L.quoteNeeds(job,q).find(n=>n.label==='Full-spread glue');assert.equal(need.kind,'pick');assert.equal(need.qty,20);const notes=require('../lib/engineered-adhesive').orderNotes({id:'d',lines:{a:{jobId:'j',jobRef:'TEST',title:'Canopy engineered wood',qty:10,unit:'packs'}}},L,()=>job);assert.match(notes.join(' '),/20.*m²/);assert.doesNotMatch(notes.join(' '),/£11|£220/);assert.equal(require('../lib/quote-email').hasEngineeredFitting({...job,rooms:{r1:{...rooms.r1,spec:{floor:'flooring',fitting:false}}}},q,L),false);}finally{s.close();}});

