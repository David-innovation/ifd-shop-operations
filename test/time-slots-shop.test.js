'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../server'),{docPath}=require('../lib/store');
/* Only the fitter and the estimator give the customer a time slot. The shop's sign-in can look, not send. */
test('a time-slot text cannot be sent from the shop sign-in, and still can by the fitter on the job',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-slots-shop-')),codes=[],sent=[];
 const app=create({env:{DATA_DIR:dir,INSECURE_COOKIES:'1',SESSION_PEPPER:'test',OWNER_MOBILE:'07700900001'},now:()=>Date.parse('2026-11-11T12:00:00Z'),sendText:async(to,body)=>codes.push({to,body}),texter:{ready:true,send:async(to,body)=>{sent.push({to,body});return {ref:'SMtest'};},check:async()=>({state:'delivered'})},mailer:{ready:false},log:()=>{},pollMs:3600000});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const call=async(url,cookie,body)=>{const r=await fetch(base+url,{method:body?'POST':'GET',headers:{'x-ifd':'1',cookie:cookie||'','content-type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};};
 const login=async mobile=>{await call('/api/login/code',null,{mobile});const code=/code: (\d{6})/.exec(codes.at(-1).body)[1];const r=await fetch(base+'/api/login/verify',{method:'POST',headers:{'x-ifd':'1','content-type':'application/json'},body:JSON.stringify({mobile,code})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
 try{
  app.ensureUser('Lennox','07700900003','fitter');app.ensureUser('Trish','07700900005','shop');
  const fitter=await login('07700900003'),shop=await login('07700900005');
  app.store.setDoc(docPath('jobs/slot'),{status:'open',type:'Fitting',diary:true,date:'2026-11-12',fitter:'Lennox',ref:'ZZ-SLOT',customer:{name:'ZZ TEST slot',phone:'07700900555',address:'Test shop'},total:900,fitterDue:200});
  app.store.setDoc(docPath('settings/main'),{msgs:{testOnly:true,allow:['07700900555']}});
  const body={jobId:'slot',date:'2026-11-12',slot:'8-10am',key:'slot_shop_1'};
  const refused=await call('/api/appointments/send',shop,body);
  assert.equal(refused.status,403);assert.match(JSON.stringify(refused.data),/given by the fitter or the estimator/);
  assert.equal(sent.length,0,'nothing went to the customer');assert.equal(app.store.getDoc('jobs/slot').data.arrival,undefined);
  assert.equal((await call('/api/slot-deadlines',shop)).status,200,'the shop sign-in can still be shown where things stand');
  const ok=await call('/api/appointments/send',fitter,{...body,key:'slot_fitter_1'});assert.equal(ok.status,200);
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('the shop sign-in gets no arrival warnings; the owner still does',()=>{
 const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
 const job={status:'open',type:'Fitting',diary:true,date:'2026-11-12',fitter:'Lennox',customer:{name:'Mrs Campbell'},lines:{l1:{title:'Oak',qty:8,unit:'packs',hold:'draft',state:'allocated'}},total:420,fitterDue:150};
 const texts=ctx=>L.warningsOf(job,'2026-11-11',{},ctx).map(w=>w.text).join(' | ');
 assert.match(texts({jobs:[job]}),/Arrival time not confirmed with the customer/);
 assert.doesNotMatch(texts({jobs:[job],noSlots:true}),/Arrival time|arrival time/);
});
