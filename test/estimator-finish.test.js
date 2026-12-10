'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store');

test('a measure sent to the shop leaves the estimator\'s list but stays with the shop',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'est-finish-')),app=create({env:{DATA_DIR:dir,SESSION_PEPPER:'test'},log:()=>{},pollMs:3600000});
 try{const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const est={id:'e',role:'estimator',name:'Davy Snr'},owner={id:'o',role:'owner',name:'David'};
  const A=require('../lib/appointments').make({st:app.store,cmds:app.commands,users:()=>[est,owner],now:Date.now,L:app.rules,broadcast:()=>{}});
  app.store.setDoc(docPath('jobs/m1'),{status:'open',type:'Quote',ref:'M-1',customer:{name:'Practice'},brief:{rooms:[],choices:[]},rooms:{},pre:{v:{kind:'measure',status:'booked',who:'Davy Snr',whoId:'e',date:today,time:'10:00'}},lines:{}});
  const mine=u=>A.list(u).jobs.filter(x=>x.id==='m1').length;
  assert.equal(mine(est),1,'booked measure shows for the estimator');
  app.store.updateDoc(docPath('jobs/m1'),{measureHandover:{name:'Practice',at:new Date().toISOString()},pre:{v:{status:'done'}}});
  assert.equal(mine(est),0,'finished measure is off his screen');
  assert.equal(mine(owner),1,'the shop still sees it');
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('the finish button is pinned, saves unsaved requirements, and ends on a thank-you',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../public/estimator-handover.js'),'utf8');
 assert.match(s,/position:fixed;left:50%/);assert.match(s,/bottom:calc\(92px/);assert.match(s,/Finish & send to shop/);
 assert.match(s,/j\.saveRequirements\)await j\.saveRequirements\(\)/);
 assert.match(s,/'Thank you'/);assert.match(s,/Job complete/);assert.match(s,/off your list now/);
 assert.match(fs.readFileSync(path.join(__dirname,'../public/estimator-details.js'),'utf8'),/j\.saveRequirements=async/);
});
