'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store'),N=require('../lib/moved-notice');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* Every moved booking tells the customer its new day by itself: an email where there is an address, a text where there
   is a mobile, once per move, whoever moved it. */
const BOOKED='2026-12-11T09:00:00Z',NOW='2026-12-12T10:00:00Z';
const base=(over={})=>Object.assign({status:'open',type:'Fitting',ref:'M-TEST1',customer:{name:'Mrs Campbell',email:'customer@example.test',phone:'07700900123'},rooms:{},lines:{},quotes:{},pre:{v1:{n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-15',at:BOOKED}}},over);
const move=(over={})=>Object.assign({at:NOW,by:'u1',byName:'Libby',kind:'move',what:'Measure',visitId:'v1',from:'2026-12-14',to:'2026-12-15',fromWho:'Davy Snr',toWho:'Davy Snr',asked:'customer',reason:''},over);
function setup(time=NOW){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-moved-notice-')),sent=[],texts=[];let clock=Date.parse(time);
 const app=create({env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>clock,mailer:{ready:true,send:async m=>{sent.push(m);return {ref:'email'+sent.length};}},texter:{ready:true,send:async(to,body)=>{texts.push({to,body});return {ref:'text'+texts.length};}},log:()=>{}});
 app.store.setDoc(docPath('settings/main'),{msgs:{testOnly:false,allow:[]}});
 return {app,sent,texts,set:(id,j)=>app.store.setDoc(docPath('jobs/'+id),j),job:id=>app.store.getDoc('jobs/'+id).data,setTime:s=>clock=Date.parse(s),run:async id=>{await app.commands.movedNotices(id);await app.commands.poll();},cleanup:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('a fitting day moved in the shop: the customer is emailed and texted the new day, once',async()=>{
 const f=setup();try{
  f.set('a',base({pre:{},date:'2026-12-22',fitter:'Tess',diary:false,moves:{m1:move({what:'Fitting',visitId:undefined,from:'2026-12-18',to:'2026-12-22',fromWho:'Tess',toWho:'Tess'})}}));
  await f.run('a');await f.run('a');
  assert.equal(f.sent.length,1);const m=f.sent[0];assert.equal(m.to,'customer@example.test');assert.equal(m.subject,'Your fitting has moved · M-TEST1');
  assert.match(m.text,/^Hello Mrs Campbell,\n\nYour fitting has been moved\. It is now booked for Tuesday, 22 December 2026\.\nReference: M-TEST1/);
  assert.match(m.text,/Your fitter will text you an arrival time slot before the visit\./);assert.match(m.text,/If the day does not suit\nCall the shop on 0141 952 5200 and we will find you another day\./);
  assert.doesNotMatch(m.text,/£|pay your fitter|—|Tess|Libby|reason/i,'no money, no dashes, no staff names and no reason for the move');
  assert.match(m.html,/Your fitting has moved/);assert.match(m.html,/YOUR BOOKING/);assert.match(m.html,/M-TEST1/);assert.match(m.html,/22 December/);
  assert.equal(f.texts.length,1);assert.equal(f.texts[0].to,'+447700900123');
  assert.equal(f.texts[0].body,'Hi Mrs Campbell, your fitting has moved to Tue 22 Dec. If the new day does not suit, call 0141 952 5200. Innovation Flooring Direct');assert.ok(f.texts[0].body.length<=160,'one text, not two');
  assert.equal(f.job('a').movedNoticeIssue||'','');
  const msgs=Object.values(f.job('a').msgs||{});assert.deepEqual(msgs.map(x=>x.channel+':'+x.state).sort(),['email:sent','sms:sent']);
 }finally{f.cleanup();}
});
test('a measure moved in the shop keeps its own full email and gains the text; moved again, only the newest day is told',async()=>{
 const f=setup(BOOKED);try{
  f.set('a',base({pre:{v1:{n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-14',at:BOOKED}}}));await f.app.commands.measureBooked('a');
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].subject,'Your measure is booked · M-TEST1');assert.equal(f.texts.length,1,'the junk-folder text with the first email');
  f.setTime(NOW);const j=f.job('a');j.pre.v1=Object.assign({},j.pre.v1,{date:'2026-12-15',movedAt:NOW,movedFrom:'2026-12-14'});j.moves={m1:move()};f.set('a',j);
  await f.app.commands.measureBooked('a');await f.run('a');await f.run('a');
  assert.equal(f.sent.length,2,'one email for the move, not two');assert.equal(f.sent[1].subject,'Your measure has moved · M-TEST1');assert.match(f.sent[1].text,/Your measure has been moved\. It is now booked for Tuesday, 15 December 2026\./);
  assert.equal(f.texts.length,2);assert.equal(f.texts[1].body,'Hi Mrs Campbell, your measure has moved to Tue 15 Dec. If the new day does not suit, call 0141 952 5200. Innovation Flooring Direct');
  /* moved a second time before the first was even an hour old */
  const later='2026-12-12T10:20:00Z';f.setTime(later);const k=f.job('a');k.pre.v1=Object.assign({},k.pre.v1,{date:'2026-12-16',movedAt:later,movedFrom:'2026-12-15'});k.moves.m2=move({at:later,from:'2026-12-15',to:'2026-12-16'});f.set('a',k);
  await f.app.commands.measureBooked('a');await f.run('a');
  assert.equal(f.sent.length,3);assert.match(f.sent[2].text,/now booked for Wednesday, 16 December 2026/);assert.equal(f.texts.length,3);assert.match(f.texts[2].body,/has moved to Wed 16 Dec/);
 }finally{f.cleanup();}
});
test('a subfloor inspection, a delivery and a visit the estimator moved from their own page are all told',async()=>{
 const f=setup();try{
  f.set('s',base({ref:'M-SUB',pre:{v1:{n:1,kind:'subfloor',who:'Tess',status:'booked',date:'2026-12-15',at:BOOKED}},moves:{m1:move({what:'Subfloor inspection'})}}));
  f.set('d',base({ref:'M-DEL',type:'Delivery',pre:{},date:'2026-12-19',moves:{m1:move({what:'Delivery',visitId:undefined,from:'2026-12-17',to:'2026-12-19'})}}));
  f.set('e',base({ref:'M-EST',pre:{v1:{n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-16',at:BOOKED,rescheduleSlot:'8-10am'}},visitMoves:{x:{at:NOW,by:'u2',byName:'Davy Snr',byRole:'estimator',visitId:'v1',from:'2026-12-15',date:'2026-12-16',slot:'8-10am',reason:'Customer requested a change',note:'',messageState:'sent'}}}));
  await f.run();
  const by=ref=>f.sent.filter(m=>m.subject.endsWith(ref)),texts=f.texts.map(t=>t.body);
  assert.equal(by('M-SUB').length,1);assert.equal(by('M-SUB')[0].subject,'Your floor inspection has moved · M-SUB');assert.match(by('M-SUB')[0].text,/You will be sent an arrival time slot before the visit/);
  assert.equal(by('M-DEL').length,1);assert.match(by('M-DEL')[0].text,/Your delivery has been moved\. It is now booked for Saturday, 19 December 2026\./);assert.doesNotMatch(by('M-DEL')[0].text,/arrival time/i);
  assert.equal(by('M-EST').length,1,'the estimator’s own text went at the time; the email is added');assert.match(by('M-EST')[0].text,/We will arrive between 8 and 10am\./);
  assert.equal(texts.filter(t=>/floor inspection has moved to Tue 15 Dec/.test(t)).length,1);assert.equal(texts.filter(t=>/delivery has moved to Sat 19 Dec/.test(t)).length,1);assert.equal(texts.filter(t=>/Wed 16 Dec/.test(t)).length,0,'no second text for the estimator’s move');
 }finally{f.cleanup();}
});
test('who is not told, and what the shop is told instead',async()=>{
 const f=setup();try{
  /* a fitting already in the diary gets its job confirmation again with the new day, so only the text is added */
  assert.deepEqual(N.due(L,base({pre:{},date:'2026-12-22',fitter:'Tess',diary:true,fittingSheetRequired:true,moves:{m1:move({what:'Fitting',visitId:undefined,from:'2026-12-18',to:'2026-12-22'})}}),Date.parse(NOW)).map(x=>[x.email,x.text]),[[false,true]]);
  /* a fitting rescheduled from the diary or a fitter's page told the customer itself */
  assert.equal(N.due(L,base({pre:{},date:'2026-12-23',fitterWork:{events:{e1:{at:NOW,byName:'Tess',from:'2026-12-22',date:'2026-12-23',slot:'8-10am',purpose:'fitting',rescheduled:true,reason:'Customer requested a change',note:'Customer requested a change'}}}}),Date.parse(NOW)).length,0);
  /* not a change of day, a cancellation, an old move, a day already past, a move that is no longer the booking's day */
  const none=j=>assert.equal(N.due(L,j,Date.parse(NOW)).length,0);
  none(base({moves:{m1:move({kind:'reassign',from:'2026-12-15',to:'2026-12-15',toWho:'Tess'})}}));none(base({moves:{m1:move({kind:'cancel'})}}));none(base({moves:{m1:move({at:'2026-12-10T10:00:00Z'})}}));
  none(base({pre:{v1:{kind:'measure',status:'booked',date:'2026-12-11'}},moves:{m1:move({to:'2026-12-11'})}}));none(base({pre:{v1:{kind:'measure',status:'booked',date:'2026-12-17'}},moves:{m1:move()}}));none(base({status:'cancelled',moves:{m1:move()}}));
  /* a practice job never reaches a real customer */
  none(base({test:true,moves:{m1:move()}}));assert.equal(N.due(L,base({test:true,customer:{name:'Test',email:'david@innovationflooringdirect.com'},moves:{m1:move()}}),Date.parse(NOW)).length,1);
  /* no mobile and no email: the shop is told to ring */
  f.set('n',base({customer:{name:'Mr Landline',phone:'0141 952 5200'},pre:{},date:'2026-12-22',moves:{m1:move({what:'Fitting',visitId:undefined,from:'2026-12-18',to:'2026-12-22'})}}));
  await f.run('n');assert.equal(f.sent.length,0);assert.equal(f.texts.length,0);assert.equal(f.job('n').movedNoticeIssue,'The fitting was moved to 2026-12-22 but there is no mobile or email to tell the customer. Ring them with the new day.');
  /* a mobile but no email: the text alone is enough */
  f.set('t',base({customer:{name:'Sarah Jones',phone:'07700 900777'},pre:{},date:'2026-12-22',moves:{m1:move({what:'Fitting',visitId:undefined,from:'2026-12-18',to:'2026-12-22'})}}));
  await f.run('t');assert.equal(f.texts.length,1);assert.match(f.texts[0].body,/^Hi Sarah, your fitting has moved to Tue 22 Dec\./);assert.equal(f.job('t').movedNoticeIssue||'','');
  assert.equal(L.moveTells(f.job('t')),'The customer is texted the new day straight away. There is no email address on the job.');assert.equal(L.moveTells(f.job('n')),'There is no mobile or email for this customer, so ring them with the new day.');assert.equal(L.moveTells(base()),'The customer is emailed and texted the new day straight away.');
 }finally{f.cleanup();}
});
