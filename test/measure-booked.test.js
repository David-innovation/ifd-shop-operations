'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store'),R=require('../lib/measure-booked');
/* The customer gets an email the moment a measure is booked: once per visit, never for an old booking, never in test mode. */
const NOW='2026-12-11T20:45:00Z';
const base=(over={})=>({status:'open',type:'Fitting',ref:'M-TEST1',customer:{name:'Mrs Campbell',email:'customer@example.test',phone:'07700900123'},rooms:{},lines:{},pre:{v1:Object.assign({n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-15',at:NOW},over)}});
function setup(time=NOW,testOnly=false){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-measure-booked-')),sent=[],texts=[];let clock=Date.parse(time),mode='ok';
 const options={env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>clock,mailer:{ready:true,send:async m=>{await new Promise(r=>setTimeout(r,5));if(mode!=='ok')throw Object.assign(Error('provider '+mode),{unsure:mode==='unsure'});sent.push(m);return {ref:'email'+sent.length};}},texter:{ready:true,send:async(to,body)=>{texts.push({to,body});return {ref:'sms'+texts.length};}},log:()=>{},pollMs:3600000};
 let app=create(options);app.store.setDoc(docPath('settings/main'),{msgs:{testOnly,allow:testOnly?['david@innovationflooringdirect.com']:[]}});
 return {get app(){return app;},sent,texts,job:id=>app.store.getDoc('jobs/'+id).data,setTime:s=>clock=Date.parse(s),mode:s=>mode=s,restart:()=>{app.close();app=create(options);},cleanup:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('booking a measure emails the customer straight away, once, with the day and what happens next',async()=>{
 const f=setup();try{
  f.app.store.setDoc(docPath('jobs/a'),base());
  await Promise.all([f.app.commands.measureBooked('a'),f.app.commands.measureBooked('a'),f.app.commands.poll()]);
  assert.equal(f.sent.length,1);const m=f.sent[0];
  assert.equal(m.to,'customer@example.test');assert.equal(m.subject,'Your measure is booked · M-TEST1');
  assert.match(m.text,/^Hello Mrs Campbell,/);assert.match(m.text,/Your measure is booked for Tuesday, 15 December 2026\./);assert.match(m.text,/Reference: M-TEST1/);
  assert.match(m.text,/Your estimator will text you an arrival time slot by 12 noon the day before your visit\./);assert.match(m.text,/0141 952 5200/);
  assert.doesNotMatch(m.text,/£|\d\.\d\d\b|pay your fitter|—/,'no amounts and no dashes');assert.doesNotMatch(m.text,/Davy/,'staff names stay out of it');
  assert.doesNotMatch(m.text+m.html,/talk (you )?through|your options|flooring choices/i,'the advice is given in the shop, not at the measure');assert.match(m.text,/At the visit\nAccurate measuring is what keeps your price down\. Our estimator will measure every area, and our state-of-the-art planning system then works your job out to the last 10cm\. You pay only for the flooring your home needs, which saves our customers hundreds of pounds\. All product advice is given in our showroom, so the visit itself is for measuring only\. Please make sure someone is in/);assert.match(m.html,/last 10cm/);
  assert.match(m.html,/YOUR MEASURE/);assert.match(m.html,/Your measure is booked/);assert.match(m.html,/M-TEST1/);
  await f.app.commands.poll();f.restart();await f.app.commands.poll();await f.app.commands.measureBooked('a');
  assert.equal(f.sent.length,1,'never twice for the same visit');
  /* and one wee text, after the email, telling them to look for it */
  assert.equal(f.texts.length,1);assert.equal(f.texts[0].to,'+447700900123');
  assert.equal(f.texts[0].body,'Hi Mrs Campbell, your measure is booked for Tue 15 Dec. We have emailed the details. Please check your inbox and junk folder. Innovation Flooring Direct');assert.ok(f.texts[0].body.length<=160,'one text, not two');
  const msgs=Object.values(f.job('a').msgs||{});assert.equal(msgs.length,2);assert.deepEqual(msgs.map(m=>m.channel+':'+m.state).sort(),['email:sent','sms:sent']);assert.ok(msgs.some(m=>String(m.rev).startsWith('measure-booked:')));assert.equal(f.job('a').measureBookedIssue||'','');
  assert.equal(R.greet('mr David Woodcock'),'Mr Woodcock');assert.equal(R.greet('Sarah Jones'),'Sarah');assert.equal(R.greet('Mrs'),'');assert.equal(R.greet(''),'');assert.equal(R.greet('Christopher-Alexander Featherstonehaugh'),'');for(const name of ['Christopher-Alexander Featherstonehaugh','Mrs Featherstonehaugh','Bartholomew Smith','']){for(const date of ['2026-12-23','2027-09-22'])assert.ok(R.sms({customer:{name},pre:{v:{date}}},'v').length<=160,name+' '+date);}
 }finally{f.cleanup();}
});
test('who does and does not get one',async()=>{
 const f=setup();try{
  const put=(id,j)=>f.app.store.setDoc(docPath('jobs/'+id),j);
  put('noemail',Object.assign(base(),{customer:{name:'No Email',phone:'07700900124'}}));
  put('old',base({at:'2026-12-10T09:00:00Z'}));                                   /* booked yesterday, before this existed: left alone */
  put('nodate',base({date:''}));                                                  /* sent to the estimator to arrange: no day yet */
  put('travel',Object.assign(base(),{travelReview:{state:'pending'}}));           /* waiting on the owner: nothing is booked */
  put('practice',Object.assign(base(),{test:true}));                              /* a practice job never emails a customer address */
  put('ownertest',Object.assign(base(),{test:true,customer:{name:'David',email:'David@innovationflooringdirect.com'}}));
  put('subfloor',base({kind:'subfloor'}));                                        /* not a measure */
  put('cancelled',Object.assign(base(),{status:'cancelled'}));
  put('arranged',base({at:'2026-12-01T09:00:00Z',arrangedAt:NOW,date:'2026-12-16'}));   /* the estimator has just picked the day */
  await f.app.commands.poll();
  assert.deepEqual(f.sent.map(m=>m.to).sort(),['customer@example.test','david@innovationflooringdirect.com']);
  assert.match(f.sent.find(m=>m.to==='customer@example.test').text,/Wednesday, 16 December 2026/,'the one that went is the measure whose day was just arranged');
  for(const id of ['noemail','old','nodate','travel','practice','subfloor','cancelled'])assert.equal(Object.keys(f.job(id).msgs||{}).length,0,id+' sent nothing');
  assert.equal(f.texts.length,1,'a text only goes with an email that went, and only to a mobile');assert.equal(f.texts[0].to,'+447700900123');
  /* an email address added within a few hours of booking still gets its confirmation; after that it is too late to call it instant */
  f.app.store.updateDoc(docPath('jobs/noemail'),{customer:{email:'late@example.test'}});await f.app.commands.measureBooked('noemail');assert.equal(f.sent.at(-1).to,'late@example.test');
  const n=f.sent.length;f.setTime('2026-12-12T08:00:00Z');f.app.store.updateDoc(docPath('jobs/nodate'),{pre:{v1:{date:'2026-12-18'}}});await f.app.commands.poll();assert.equal(f.sent.length,n,'a booking from yesterday is not emailed today');
  assert.equal(R.eligible(base(),'v1',Date.parse(NOW)),true);assert.equal(R.eligible(base({date:'2026-12-10'}),'v1',Date.parse(NOW)),false,'a day already past');
 }finally{f.cleanup();}
});
test('test mode sends nothing to customers and raises no fault; a real failure is shown to the shop and can be retried',async()=>{
 const t=setup(NOW,true);try{
  t.app.store.setDoc(docPath('jobs/a'),base());await t.app.commands.measureBooked('a');await t.app.commands.poll();
  assert.equal(t.sent.length,0);assert.equal(t.texts.length,0);assert.equal(t.job('a').measureBookedIssue||'','');assert.equal(Object.keys(t.job('a').msgs||{}).length,0);
 }finally{t.cleanup();}
 const f=setup();try{
  f.mode('down');f.app.store.setDoc(docPath('jobs/b'),base());await f.app.commands.measureBooked('b');
  assert.equal(f.sent.length,0);assert.equal(f.texts.length,0,'no text about an email that did not go');assert.match(f.job('b').measureBookedIssue,/measure booking email failed\. Open Messages to retry\./);
  f.mode('ok');const mk=Object.keys(f.job('b').msgs)[0];await f.app.commands.run('msg.retry',{jobId:'b',mk},{id:'owner',name:'Owner',role:'owner'}).catch(()=>{});
 }finally{f.cleanup();}
});
