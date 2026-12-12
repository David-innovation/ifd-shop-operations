'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8')),plain=x=>JSON.parse(JSON.stringify(x));
/* Nothing is moved or cancelled without a record: who asked, why, who did it. The record stays on the job for good,
   so a customer who keeps moving, or staff who keep having to move things, can be seen. */
const AT='2026-12-12T10:00:00Z',owner={id:'u1',name:'David',role:'owner'};
const base=()=>({status:'open',type:'Fitting',ref:'M-1',customer:{name:'Mrs Campbell',phone:'07700 900123'},rooms:{},lines:{},quotes:{},log:{g1:{at:'2026-12-11T09:00:00Z',by:'u1',text:'Measure booked for Mon 14 Dec with Davy Snr'}},pre:{v1:{n:1,kind:'measure',who:'Davy Snr',status:'booked',date:'2026-12-14',slot:'AM',at:'2026-12-11T09:00:00Z'}}});
function setup(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-moves-')),app=create({env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>Date.parse(AT),log:()=>{}}),d=docPath('jobs/a');app.store.setDoc(d,base());
 const write=(patch,isSet=false)=>{const data=plain(patch);app.commands.guardJobWrite(d,data,isSet,owner);if(isSet)app.store.setDoc(d,data);else app.store.updateDoc(d,data);return app.store.getDoc('jobs/a').data;};
 return {app,d,write,job:()=>app.store.getDoc('jobs/a').data,cleanup:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};}
const move=(over={})=>Object.assign({at:AT,by:'u1',byName:'Libby',kind:'move',what:'Measure',visitId:'v1',from:'2026-12-14',to:'2026-12-15',fromWho:'Davy Snr',toWho:'Davy Snr',asked:'customer',reason:'Working that day'},over);

test('a move says what moved, who asked, why and who did it, in plain words',()=>{
 assert.equal(L.moveText(move()),'Measure moved from Mon 14 Dec to Tue 15 Dec. The customer asked: Working that day. Done by Libby.');
 assert.equal(L.moveText(move({reason:''})),'Measure moved from Mon 14 Dec to Tue 15 Dec. The customer asked. Done by Libby.');
 assert.equal(L.moveText(move({asked:'shop',reason:'Davy off sick',toWho:'Tess'})),'Measure moved from Mon 14 Dec to Tue 15 Dec, now with Tess (was Davy Snr). Not the customer. Reason: Davy off sick. Done by Libby.');
 assert.equal(L.moveText(move({kind:'reassign',to:'2026-12-14',toWho:'Tess',asked:'shop',reason:'Davy off sick'})),'Measure on Mon 14 Dec passed from Davy Snr to Tess. Not the customer. Reason: Davy off sick. Done by Libby.');
 assert.equal(L.moveText(move({kind:'cancel',to:undefined})),'Measure on Mon 14 Dec cancelled. The customer asked: Working that day. Done by Libby.');
 assert.equal(L.moveText(move({asked:'',reason:'',byName:'David',auto:true})),'Measure moved from Mon 14 Dec to Tue 15 Dec. No reason was recorded. Done by David.');
 assert.equal(L.moveProblem(move()),'');assert.equal(L.moveProblem(move({reason:''})),'','the customer asking is reason enough');
 assert.match(L.moveProblem(move({asked:''})),/Say why/);assert.match(L.moveProblem(move({asked:'shop',reason:'  '})),/Type the reason/);assert.match(L.moveProblem(move({asked:'shop',reason:'abc'})),/Type the reason/);assert.match(L.moveProblem(move({byName:' '})),/Put your name in/);
});
test('moves from the shop, an estimator’s own page and a rescheduled fitting are all counted, per job and per customer',()=>{
 const j={customer:{phone:'07700 900123'},pre:{v1:{kind:'measure'}},moves:{a:move(),b:move({at:'2026-12-13T10:00:00Z',asked:'shop',reason:'Davy double booked',byName:'Sam'}),c:move({at:'2026-12-13T12:00:00Z',kind:'cancel',asked:'customer'})},
  visitMoves:{x:{at:'2026-12-14T09:00:00Z',byName:'Davy Snr',visitId:'v1',from:'2026-12-15',date:'2026-12-16',slot:'8-10am',reason:'Customer requested a change',note:'Asked for the Wednesday'}},
  fitterWork:{events:{e1:{at:'2026-12-20T09:00:00Z',byName:'Tess',from:'2026-12-22',date:'2026-12-23',slot:'8-10am',purpose:'fitting',rescheduled:true,reason:'Fitter illness / emergency',note:'Fitter illness / emergency: flu'},e2:{at:'2026-12-21T09:00:00Z',byName:'Tess',from:'2026-12-23',date:'2026-12-28',slot:'8-10am',purpose:'return',rescheduled:false,note:'Finish the door bar'}}}};
 const all=L.movesOf(j);assert.equal(all.length,5,'a return visit that was booked, not moved, is not a move');
 assert.equal(all.map(m=>m.source+':'+m.kind+':'+m.asked).join(' '),'shop:move:customer shop:move:shop shop:cancel:customer estimator:move:customer fitting:move:shop');
 assert.equal(L.moveText(all[3]),'Measure moved from Tue 15 Dec to Wed 16 Dec 8-10am. The customer asked: Asked for the Wednesday. Done by Davy Snr.');
 assert.equal(L.moveText(all[4]),'Fitting moved from Tue 22 Dec to Wed 23 Dec 8-10am. Not the customer. Reason: Fitter illness / emergency: flu. Done by Tess.');
 assert.deepEqual(plain(L.moveCounts(j)),{moves:4,customer:2,shop:2,none:0,cancels:1,cancelsCustomer:1});
 /* the same customer on another job, matched on the mobile however it was typed */
 const other={customer:{phone:'+44 7700 900123'},moves:{z:move({at:'2026-11-01T10:00:00Z'})}},stranger={customer:{phone:'07700 900999'},moves:{z:move()}};
 assert.deepEqual(plain(L.customerMoves([j,other,stranger],j)),{customer:3,cancels:1,jobs:2});assert.equal(L.customerKey({customer:{email:' A@B.co '}}),'ea@b.co');assert.equal(L.customerKey({}),'');
});
test('every history line is told apart by what it was',()=>{
 const kind=t=>L.logKind({text:t});
 assert.equal(L.logKind({text:'x',kind:'move',asked:'customer'}),'move-customer');assert.equal(L.logKind({text:'x',kind:'move',asked:'shop'}),'move-shop');assert.equal(L.logKind({text:'x',kind:'move',asked:''}),'move-none');assert.equal(L.logKind({text:'x',kind:'move',asked:'cancel-customer'}),'cancel');
 assert.equal(kind('Job cancelled'),'cancel');assert.equal(kind('Davy moved estimator visit 2026-12-14 to 2026-12-15 8-10am. Customer requested a change'),'move-customer');
 assert.equal(kind('Customer agreed fitting visit 2026-12-18 8-10am. Fitter illness / emergency: flu'),'move-shop');assert.equal(kind('Customer agreed return visit 2026-12-18 8-10am. Finish the door bar'),'booked');
 assert.equal(kind('Measure / size check booked for Mon 14 Dec with Davy Snr'),'booked');assert.equal(kind('The customer said yes to the quote of £1,200.00. Taken by Libby.'),'sold');assert.equal(kind('Quote of £900 saved'),'quote');
 assert.equal(kind('Cutting plan made automatically: 52.00m² of carpet'),'stock');assert.equal(kind('Sent back to the shop by Tess: no access'),'back');assert.equal(kind('What the measure is for was updated.'),'measure');assert.equal(kind('Rang about the colour'),'note');
 for(const k of ['move-customer','move-shop','move-none','cancel','booked','sold','money','quote','message','stock','measure','done','back','note'])assert.ok(L.LOG_KINDS[k],k+' has a label');
});
test('the server keeps the record: a move needs its reason, and history can be added to but never changed or removed',()=>{
 const f=setup();try{
  /* a move with its reason is saved as sent */
  let j=f.write({pre:{v1:{date:'2026-12-15',movedAt:AT,movedFrom:'2026-12-14'}},moves:{m1:move()},log:{g2:{at:AT,by:'u1',text:L.moveText(move()),kind:'move',asked:'customer'}}});
  assert.equal(Object.keys(j.moves).length,1);assert.equal(j.moves.m1.reason,'Working that day');assert.equal(Object.keys(j.log).length,2);
  /* not the customer, and nothing typed: refused */
  assert.throws(()=>f.write({pre:{v1:{date:'2026-12-16'}},moves:{m2:move({from:'2026-12-15',to:'2026-12-16',asked:'shop',reason:''})}}),e=>e.code==='move_reason'&&/Type the reason/.test(e.message));
  assert.throws(()=>f.write({moves:{m2:move({asked:''})}}),e=>e.code==='move_reason');assert.throws(()=>f.write({moves:{m2:move({byName:''})}}),e=>e.code==='move_reason');
  assert.equal(f.job().pre.v1.date,'2026-12-15');
  /* the record and the history cannot be rewritten or taken out */
  assert.throws(()=>f.write({moves:{m1:{reason:'Something else'}}}),e=>e.code==='move_history');assert.throws(()=>f.write({moves:{m1:null}}),e=>e.code==='move_history');assert.throws(()=>f.write({moves:null}),e=>e.code==='move_history');
  assert.throws(()=>f.write({log:{g1:{text:'Changed'}}}),e=>e.code==='history_kept');assert.throws(()=>f.write({log:{g2:null}}),e=>e.code==='history_kept');
  assert.throws(()=>f.write({...f.job(),log:{}},true),e=>e.code==='history_kept','a whole-job save cannot drop the history either');assert.throws(()=>f.write({...f.job(),moves:{}},true),e=>e.code==='move_history');
  /* adding to the history is fine, and so is any other change */
  j=f.write({notes:'Dog in the house',log:{g3:{at:AT,by:'u1',text:'Notes updated'}}});assert.equal(j.notes,'Dog in the house');assert.equal(Object.keys(j.log).length,3);
 }finally{f.cleanup();}
});
test('a move or a cancelled visit that arrives with no record is written down anyway, marked as having no reason',()=>{
 const f=setup();try{
  let j=f.write({pre:{v1:{date:'2026-12-16'}}});let ms=Object.values(j.moves);assert.equal(ms.length,1);
  assert.deepEqual({kind:ms[0].kind,what:ms[0].what,visitId:ms[0].visitId,from:ms[0].from,to:ms[0].to,asked:ms[0].asked,auto:ms[0].auto,byName:ms[0].byName},{kind:'move',what:'Measure',visitId:'v1',from:'2026-12-14',to:'2026-12-16',asked:'',auto:true,byName:'David'});
  const line=Object.values(j.log).find(x=>x.kind==='move');assert.equal(line.text,'Measure moved from Mon 14 Dec to Wed 16 Dec AM. No reason was recorded. Done by David.');assert.equal(L.logKind(line),'move-none');
  assert.deepEqual(plain(L.moveCounts(j)),{moves:1,customer:0,shop:0,none:1,cancels:0,cancelsCustomer:0});
  /* passed to someone else on the same day, then cancelled */
  j=f.write({pre:{v1:{who:'Tess'}}});assert.equal(Object.values(j.moves).filter(m=>m.kind==='reassign').length,1);
  j=f.write({pre:{v1:{status:'cancelled'}}});const c=Object.values(j.moves).find(m=>m.kind==='cancel');assert.equal(c.auto,true);assert.equal(c.from,'2026-12-16');assert.equal(L.logKind(Object.values(j.log).find(x=>x.asked==='cancel-none')),'cancel');
  /* a fitting day moved with no record */
  f.app.store.setDoc(f.d,{...base(),pre:{},date:'2026-12-18',fitter:'Tess',diary:false});
  j=f.write({date:'2026-12-22'});ms=Object.values(j.moves||{});assert.equal(ms.length,1);assert.equal(ms[0].what,'Fitting');assert.equal(ms[0].from,'2026-12-18');assert.equal(ms[0].to,'2026-12-22');
  /* a day set for the first time, a slot, or a job with no change of day is not a move */
  f.app.store.setDoc(f.d,{...base(),pre:{}});j=f.write({date:'2026-12-18',fitter:'Tess'});assert.equal(j.moves,undefined);j=f.write({slot:'AM',notes:'x'});assert.equal(j.moves,undefined);
  /* a move that comes with its record is not written down twice */
  j=f.write({date:'2026-12-19',moves:{m1:move({what:'Fitting',visitId:undefined,from:'2026-12-18',to:'2026-12-19'})}});assert.equal(Object.keys(j.moves).length,1);assert.equal(j.moves.m1.asked,'customer');
 }finally{f.cleanup();}
});
test('a fitter or estimator moving a booking has to type what happened unless the customer asked',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../lib/fitter-work.js'),'utf8'),est=fs.readFileSync(path.join(__dirname,'../lib/estimator-reschedule.js'),'utf8'),form=fs.readFileSync(path.join(__dirname,'../public/reschedule.js'),'utf8');
 for(const s of [src,est])assert.match(s,/reason!=='Customer requested a change'&&(details|note)\.length<5/);
 assert.match(form,/has to be typed unless the customer asked/);assert.match(form,/reason\.value!=='Customer requested a change'&&note\.value\.trim\(\)\.length<5/);
});
