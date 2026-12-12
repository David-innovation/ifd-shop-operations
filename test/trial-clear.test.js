'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store'),TC=require('../lib/trial-clear');
/* Clearing the trial: the owner keeps the real jobs, the rest go for good, and a backup is emailed first */
const owner={id:'u1',name:'David',role:'owner'},shop={id:'u2',name:'Libby',role:'shop'};
function setup(backupFails){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-clear-')),app=create({env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>Date.parse('2026-12-12T14:00:00Z'),log:()=>{}});
 const put=(id,ref,name)=>app.store.setDoc(docPath('jobs/'+id),{status:'open',ref,customer:{name},lines:{}});
 put('a','M-B80KH','Lisa Kennedy');put('b','M-BSMRM','Gemma Lynch');put('c','M-WWF10','David Woodcock');put('d','M-6SFFJ','Test Customer');
 app.store.setDoc(docPath('tasks/t1'),{jobId:'c',text:'x'});app.store.setDoc(docPath('tasks/t2'),{jobId:'a',text:'y'});
 app.store.setDoc(docPath('deliveries/v1'),{ref:'PO-1',lines:{a1:{jobId:'d'}}});
 const backups=[],tc=TC.make({st:app.store,backup:{run:async by=>{if(backupFails)throw Error('Email is not set up');backups.push(by);}},broadcast:()=>{}});
 return {app,tc,backups,ids:()=>app.store.list('jobs').map(j=>j.id).sort(),cleanup:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};}
test('only the owner sees the list, and every job is on it',()=>{const s=setup();try{
 assert.deepEqual(s.tc.list(owner).jobs.map(j=>j.ref).sort(),['M-6SFFJ','M-B80KH','M-BSMRM','M-WWF10']);assert.throws(()=>s.tc.list(shop),e=>e.status===403);}finally{s.cleanup();}});
test('the ticked jobs stay, the rest and their tasks go, and the backup is sent first',async()=>{const s=setup();try{
 const r=await s.tc.clear(owner,{keep:['a','b'],expect:2,confirm:'clear'});
 assert.deepEqual(s.ids(),['a','b']);assert.equal(r.removed,2);assert.equal(r.tasks,1);assert.deepEqual(s.backups,['u1']);
 assert.deepEqual(s.app.store.list('tasks').map(t=>t.id),['t2']);assert.deepEqual(r.deliveries.map(d=>d.id),['v1'],'a delivery naming a removed job is listed, not deleted');}finally{s.cleanup();}});
test('nothing goes without the word, a kept job, a matching count, a backup, or the owner',async()=>{
 for(const [b,fails,who] of [[{keep:['a'],expect:3,confirm:''}],[{keep:[],expect:4,confirm:'CLEAR'}],[{keep:['a','b'],expect:3,confirm:'CLEAR'}],[{keep:['a','zz'],expect:2,confirm:'CLEAR'}],[{keep:['a','b'],expect:2,confirm:'CLEAR'},true],[{keep:['a','b'],expect:2,confirm:'CLEAR'},false,shop]]){
  const s=setup(fails);try{await assert.rejects(s.tc.clear(who||owner,b),e=>e.code==='trial_clear');assert.deepEqual(s.ids(),['a','b','c','d']);}finally{s.cleanup();}}});
