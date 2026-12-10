'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../server'),fakeMail=require('../testkit/fake-mail'),store=require('../lib/store');

async function boot(){
 const box=fakeMail.make(),port=await box.listen(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-late-'));
 const app=create({env:{DATA_DIR:dir,INSECURE_COOKIES:'1',SESSION_PEPPER:'t',OWNER_NAME:'David',OWNER_MOBILE:'07700 900001',SMTP_HOST:'127.0.0.1',SMTP_PORT:String(port),SMTP_SECURE:'off',EMAIL_FROM:'Floor Pilot <sales@example.test>'},log:()=>{},sendText:async()=>{},fetch:async()=>({ok:false,status:500,json:async()=>({}),text:async()=>''}),pollMs:3600000});
 app.store.setDoc(store.docPath('settings/main'),{msgs:{testOnly:false}});
 return {app,box,stop:()=>{app.close();box.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
const job=(due,date='2026-12-17')=>({ref:'IFD-501',status:'open',type:'Fitting',date,fitter:'Lennox',diary:true,customer:{name:'Mrs Reid'},lines:{a:{title:'Oak 14mm engineered',qty:12,unit:'packs',hold:'supplier',state:'ordered',due,deliveryId:'d1',supplierReference:'WI-778'}}});

test('staff are emailed at once when the supplier confirms stock for the fitting day or later, and only once per date',async()=>{
 const s=await boot();try{
  const {app,box}=s,put=(id,j)=>app.store.setDoc(store.docPath('jobs/'+id),j);
  app.store.setDoc(store.docPath('deliveries/d1'),{orderRef:'IFD-PO-ABC123',supplierEmail:'orders@supplier.test',status:'open'});
  put('early',job('2026-12-15'));put('late',job('2026-12-18'));put('sameday',job('2026-12-17'));
  await app.commands.lateDeliveries();
  const sent=box.state.got;assert.equal(sent.length,2,'early arrival is fine; same day and later are not');
  for(const m of sent){assert.deepEqual(m.to,['admin@innovationflooringdirect.com']);assert.match(m.subject,/^URGENT · Stock arrives after the fitting · IFD-501 · Mrs Reid$/);}
  const late=sent.find(m=>/Fri 18 Dec/.test(m.text));assert.match(late.text,/Fitting: Thu 17 Dec with Lennox/);assert.match(late.text,/Oak 14mm engineered, 12 packs/);assert.match(late.text,/Our order IFD-PO-ABC123, supplier ref WI-778/);assert.doesNotMatch(late.text,/—/);assert.doesNotMatch(late.text,/Please check your fitting before paying/,'customer payment note is not put on a staff alert');
  assert.ok(sent.some(m=>/the fitting day itself/.test(m.text)));
  assert.equal(app.store.getDoc('jobs/late').data.msgs[Object.keys(app.store.getDoc('jobs/late').data.msgs)[0]].state,'sent','recorded on the job');
  await app.commands.lateDeliveries();assert.equal(box.state.got.length,2,'not sent twice');
  app.store.updateDoc(store.docPath('jobs/late'),{lines:{a:{due:'2026-12-19'}}});await app.commands.lateDeliveries();assert.equal(box.state.got.length,3,'a new later date is a new alert');
  app.store.updateDoc(store.docPath('jobs/late'),{date:'2026-12-22'});await app.commands.lateDeliveries();assert.equal(box.state.got.length,3,'fitting moved after the delivery: nothing to alert');
  app.store.updateDoc(store.docPath('jobs/early'),{status:'done'});app.store.updateDoc(store.docPath('jobs/early'),{lines:{a:{due:'2026-12-30'}}});await app.commands.lateDeliveries();assert.equal(box.state.got.length,3,'closed jobs are left alone');
 }finally{s.stop();}
});

test('a supplier reply with a date after the fitting puts the late date on the job and the shop is alerted',async()=>{
 const s=await boot();try{
  const {app,box}=s,st=app.store,L=app.rules;
  st.setDoc(store.docPath('jobs/j1'),{...job(''),lines:{a:{title:'Oak 14mm engineered',qty:12,unit:'packs',hold:'supplier',state:'ordered',deliveryId:'d1'}}});
  st.setDoc(store.docPath('deliveries/d1'),{orderRef:'IFD-PO-ABC123',supplierEmail:'orders@supplier.test',status:'open',lines:{x:{jobId:'j1',jobLine:'a',qty:12,unit:'packs',title:'Oak 14mm engineered'}}});
  const sm=require('../lib/supplier-mail').make({st,L,env:{},now:()=>Date.now(),broadcast:()=>{},mailer:null});
  assert.equal(sm.ingest({key:'k1',orderId:'d1',from:'orders@supplier.test',subject:'Re: IFD-PO-ABC123',authenticated:true,text:'Order status: confirmed\nDelivery date: 2026-12-21\nSupplier reference: WI-900\n'}),true);
  assert.equal(st.getDoc('jobs/j1').data.lines.a.due,'2026-12-21');
  assert.ok(L.warningsOf(st.getDoc('jobs/j1').data,'2026-12-10').some(w=>w.tone==='bad'&&/after the job date/.test(w.text)),'job flagged red');
  await app.commands.lateDeliveries();assert.equal(box.state.got.length,1);assert.match(box.state.got[0].text,/Supplier says it arrives: Mon 21 Dec\. Our order IFD-PO-ABC123, supplier ref WI-900\./);
 }finally{s.stop();}
});
