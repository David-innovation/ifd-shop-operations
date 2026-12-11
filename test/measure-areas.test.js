'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store'),E=require('../lib/estimator-details');
/* A measure booked area by area: each area keeps its own floor and its own extras all the way to the estimator's rooms. */
function rig(brief){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'areas-')),app=create({env:{DATA_DIR:dir,SESSION_PEPPER:'test'},log:()=>{},pollMs:3600000}),user={id:'e',role:'estimator',name:'Estimator'};
 app.store.setDoc(docPath('jobs/j'),{status:'open',type:'Fitting',customer:{name:'Practice'},brief,rooms:{},pre:{m:{kind:'measure',status:'booked',whoId:'e'}},lines:{}});
 const W=require('../lib/estimator-workflow').make({st:app.store,allowed:(v,u)=>u.id==='e',visitJob:()=>({}),L:app.rules,now:Date.now,broadcast:()=>{}}),get=()=>app.store.getDoc('jobs/j').data;
 return {app,get,prepare:()=>W.prepareRooms({jobId:'j',visitId:'m',version:E.token(get())},user),room:name=>Object.values(get().rooms).find(r=>r.name===name),close:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
const choices=[{k:'carpet',title:'Cormar Apollo Plus — Silver',type:'Carpet roll',unit:'m',w:4,widths:[4,5]},{k:'lam',title:'Kensington Oak 8mm Laminate',type:'laminate flooring',unit:'packs'}];
test('underlay in the hall and stairs but not the bedrooms: each area’s ticks reach its own room',()=>{
 const r=rig({rooms:[{name:'Hall, stairs and landing',want:'carpet',also:['Underlay','Grippers','Door bars']},{name:'Bedroom 1',want:'carpet',also:['Grippers']},{name:'Bedroom 2',want:'carpet',also:['Grippers']},{name:'Kitchen',want:'lam',also:[]},{name:'Dining room',want:'lam',also:['Underlay']}],choices,also:['Underlay','Grippers','Door bars']});
 try{
  r.prepare();assert.equal(Object.keys(r.get().rooms).length,5);
  const hsl=r.room('Hall, stairs and landing'),bed=r.room('Bedroom 1'),bed2=r.room('Bedroom 2'),kitchen=r.room('Kitchen'),dining=r.room('Dining room');
  assert.deepEqual([hsl.spec.floor,hsl.spec.underlay,hsl.spec.gripper],['carpet',true,true]);
  assert.deepEqual([bed.spec.floor,bed.spec.underlay,bed.spec.gripper],['carpet',false,true],'no underlay in the bedroom, grippers still wanted');
  assert.deepEqual([bed2.spec.underlay,bed2.spec.gripper],[false,true]);
  assert.deepEqual([kitchen.spec.floor,kitchen.spec.underlay,kitchen.spec.gripper],['flooring',false,undefined],'a hard floor is not asked about grippers');
  assert.equal(dining.spec.underlay,true);assert.equal(bed.want,'carpet');assert.equal(kitchen.want,'lam');
  assert.equal(r.app.rules.briefLine(r.get()),'Hall, stairs and landing: Cormar Apollo Plus — Silver (underlay, grippers, door bars); Bedroom 1: Cormar Apollo Plus — Silver (grippers); Bedroom 2: Cormar Apollo Plus — Silver (grippers); Kitchen: Kensington Oak 8mm Laminate; Dining room: Kensington Oak 8mm Laminate (underlay)');
 }finally{r.close();}
});
test('an area with no floor chosen yet is left for the estimator to answer',()=>{
 const r=rig({rooms:[{name:'Lounge',want:'',also:['Underlay']},{name:'Bedroom',want:'carpet',also:[]}],choices,also:['Underlay']});
 try{r.prepare();assert.equal(r.room('Lounge').spec.underlay,undefined);assert.equal(r.room('Bedroom').spec.underlay,false);}finally{r.close();}
});
test('a booking made the old way, with one list of extras for the whole job, still reads the same and now takes the ticks as written',()=>{
 const r=rig({rooms:[{name:'Bedroom',want:'carpet'},{name:'Kitchen',want:'lam'}],choices,also:['Underlay','Grippers']});
 try{
  r.prepare();assert.deepEqual([r.room('Bedroom').spec.underlay,r.room('Bedroom').spec.gripper],[true,true]);assert.equal(r.room('Kitchen').spec.underlay,undefined);
  assert.equal(r.app.rules.briefLine(r.get()),'Bedroom, Kitchen. chosen: Cormar Apollo Plus — Silver, Kensington Oak 8mm Laminate. also to price: underlay, grippers');
 }finally{r.close();}
});
