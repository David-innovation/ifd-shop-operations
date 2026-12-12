'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store'),R=require('../lib/measure-booked');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* A customer rings to move their measure. The shop moves it in one place, the customer is emailed the new day, and a
   job that is only a measure so far shows the customer, the visit and what it is for, with nothing about installation. */
const NOW='2026-12-11T20:45:00Z',LATER='2026-12-12T09:10:00Z';
const base=(over={})=>({status:'open',type:'Fitting',ref:'M-TEST1',customer:{name:'Mrs Campbell',email:'customer@example.test',phone:'07700900123'},rooms:{},lines:{},pre:{v1:Object.assign({n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-15',at:NOW},over)}});
function setup(time=NOW){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-measure-moved-')),sent=[],texts=[];let clock=Date.parse(time);
 const app=create({env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>clock,mailer:{ready:true,send:async m=>{sent.push(m);return {ref:'email'+sent.length};}},texter:{ready:true,send:async(to,body)=>{texts.push({to,body});return {ref:'text'+texts.length};}},log:()=>{}});
 app.store.setDoc(docPath('settings/main'),{msgs:{testOnly:false,allow:[]}});
 return {app,sent,texts,job:id=>app.store.getDoc('jobs/'+id).data,setTime:s=>clock=Date.parse(s),cleanup:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('a moved measure emails the customer its new day, once for each move, with no second junk-folder text',async()=>{
 const f=setup();try{
  f.app.store.setDoc(docPath('jobs/a'),base());await f.app.commands.measureBooked('a');
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].subject,'Your measure is booked · M-TEST1');assert.equal(f.texts.length,1);
  f.setTime(LATER);const j=f.job('a');j.pre.v1=Object.assign({},j.pre.v1,{date:'2026-12-16',movedAt:LATER,movedFrom:'2026-12-15'});f.app.store.setDoc(docPath('jobs/a'),j);
  await f.app.commands.measureBooked('a');await f.app.commands.measureBooked('a');await f.app.commands.poll();
  assert.equal(f.sent.length,2,'one email for the move');const m=f.sent[1];
  assert.equal(m.subject,'Your measure has moved · M-TEST1');assert.match(m.text,/^Hello Mrs Campbell,\n\nYour measure has been moved\. It is now booked for Wednesday, 16 December 2026\.\nReference: M-TEST1/);
  assert.doesNotMatch(m.text,/Thank you for choosing/);assert.match(m.text,/arrival time slot by 12 noon the day before/);assert.match(m.text,/If the day does not suit\nCall the shop on 0141 952 5200/);
  assert.match(m.html,/Your measure has moved/);assert.doesNotMatch(m.html,/Your measure is booked/);assert.match(m.html,/16 December/);
  assert.equal(f.texts.length,1,'the junk-folder text is for the first email only');
  /* moved again: one more email, for the newest day */
  const later='2026-12-12T11:00:00Z';f.setTime(later);const k=f.job('a');k.pre.v1=Object.assign({},k.pre.v1,{date:'2026-12-17',movedAt:later,movedFrom:'2026-12-16'});f.app.store.setDoc(docPath('jobs/a'),k);
  await f.app.commands.measureBooked('a');await f.app.commands.poll();
  assert.equal(f.sent.length,3);assert.match(f.sent[2].text,/now booked for Thursday, 17 December 2026/);assert.equal(f.texts.length,1);
 }finally{f.cleanup();}
});
test('a change that keeps the day, and a booking moved long ago, send nothing',async()=>{
 const f=setup();try{
  f.app.store.setDoc(docPath('jobs/a'),base());await f.app.commands.measureBooked('a');assert.equal(f.sent.length,1);
  f.setTime(LATER);const j=f.job('a');j.pre.v1=Object.assign({},j.pre.v1,{who:'Shop',slot:'PM'});f.app.store.setDoc(docPath('jobs/a'),j);   /* same day, another person: no movedAt */
  await f.app.commands.measureBooked('a');assert.equal(f.sent.length,1);
  f.app.store.setDoc(docPath('jobs/b'),base({date:'2026-12-20',at:'2026-12-01T10:00:00Z',movedAt:'2026-12-02T10:00:00Z',movedFrom:'2026-12-18'}));   /* moved ten days ago, before this went live */
  await f.app.commands.measureBooked('b');await f.app.commands.poll();assert.equal(f.sent.length,1);
  assert.notEqual(R.rev('v1',{date:'2026-12-16',movedAt:LATER}),R.rev('v1',{date:'2026-12-15'}));assert.equal(R.rev('v1'),R.rev('v1',{date:'2026-12-15'}),'the first booking keeps the key it always had');
  assert.notEqual(R.rev('v1',{date:'2026-12-16',movedAt:LATER}),R.rev('v1',{date:'2026-12-17',movedAt:LATER}));
 }finally{f.cleanup();}
});
test('a job that is only a measure so far is known as one, until the measure is done, quoted or sold',()=>{
 const v={n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-15'},job=(over={})=>Object.assign({status:'open',type:'Fitting',customer:{name:'A'},rooms:{},lines:{},quotes:{},pre:{v1:v}},over);
 assert.equal(L.measurePending(job()),true);assert.equal(L.preSale(job()),true);assert.equal(L.measureVisit(job()).k,'v1');
 assert.equal(L.measurePending(job({pre:{v1:Object.assign({},v,{kind:'both'})}})),true);
 assert.equal(L.measurePending(job({pre:{v1:Object.assign({},v,{status:'done'})}})),false,'measured: the price comes next');
 assert.equal(L.preSale(job({pre:{v1:Object.assign({},v,{status:'done'})}})),true,'but nothing is sold yet, so still nothing about installation');
 assert.equal(L.measurePending(job({pre:{v1:Object.assign({},v,{status:'cancelled'})}})),false);
 assert.equal(L.measurePending(job({pre:{v1:Object.assign({},v,{kind:'subfloor'})}})),false,'a subfloor check on its own is not a measure');
 assert.equal(L.measurePending(job({quotes:{q1:{at:'2026-12-12T10:00:00Z',lines:[{label:'Flooring',price:100}]}}})),false);
 for(const sold of [{accepted:{at:'2026-12-12T10:00:00Z',q:'q1'}},{lines:{l1:{n:1,title:'Carpet',qty:4,unit:'m'}}},{status:'cancelled'},{status:'done'}]){assert.equal(L.measurePending(job(sold)),false);assert.equal(L.preSale(job(sold)),false);}
 assert.equal(L.measurePending(null),false);assert.equal(L.preSale(null),false);assert.equal(L.measureVisit({}),null);
 assert.equal(L.visitWord('measure'),'measure');assert.equal(L.visitWord('both'),'measure');assert.equal(L.visitWord('subfloor'),'subfloor inspection');
});
