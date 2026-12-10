'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),D=require('../lib/room-drawing'),{create}=require('../server'),{docPath}=require('../lib/store'),E=require('../lib/estimator-details'),V=require('../lib/job-layout');
const rect=level=>D.clean({level,points:[{x:100,y:100},{x:400,y:100},{x:400,y:400},{x:100,y:400}],closed:true,lengths:[3,3,3,3],doors:[{id:'door',wall:0,t:.2,width:.8,bar:'no'}]});
const stairs=()=>({kind:'straight',name:'Ground to first',x:100,y:100,count:13,width:.9,tread:25,riser:18});
test('old conflicting landing draft saves, keeps one staircase linking the two floors, drops the cross-floor doorway, preserves stairs, stock and quotes; repeated save is stable',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'separate-floors-')),app=create({env:{DATA_DIR:dir,SESSION_PEPPER:'test'},log:()=>{},pollMs:3600000});
 try {
  const lower=rect('ground'),upper=rect('ground');lower.stairs=D.clean({stairs:[stairs()]}).stairs;lower.stairTo='upper';upper.stairTo='lower';upper.doors[0].partner='lower:door';lower.doors[0].partner='upper:door';
  const j={status:'open',pre:{m:{kind:'measure',status:'booked'}},rooms:{lower:{name:'Bottom hall',drawing:lower,spec:{floor:'carpet'},area:11.925},upper:{name:'Top landing',drawing:upper,drawingDraft:{drawing:{...upper,level:'first'},issue:'different floor levels'},spec:{floor:'carpet'}},loft:{name:'Loft',drawing:rect('second'),spec:{floor:'carpet'}}},quotes:{q:{total:1234}},lines:{x:{qty:5}}};app.store.setDoc(docPath('jobs/house'),j);
  const save=require('../lib/estimator-drawing').make({st:app.store,allowed:()=>true,visitJob:()=>({}),L:app.rules,now:Date.now,broadcast:()=>{}}),u={id:'e',role:'estimator',name:'Davy'};
  let result=save({jobId:'house',visitId:'m',version:E.token(j),roomKey:'upper',drawing:j.rooms.upper.drawingDraft.drawing},u),saved=app.store.getDoc('jobs/house').data;
  assert.ok(!result.draft);assert.equal(saved.rooms.upper.drawingDraft,null);assert.equal(saved.rooms.upper.drawing.level,'first');assert.equal(saved.rooms.upper.drawing.stairTo,'lower');assert.equal(saved.rooms.lower.drawing.stairTo,'upper');assert.equal(saved.rooms.lower.drawing.stairDirection,'up');assert.equal(saved.rooms.upper.drawing.stairDirection,'down');assert.equal(saved.rooms.upper.drawing.doors[0].partner,'');assert.deepEqual(saved.rooms.lower.drawing.stairs,lower.stairs);assert.deepEqual(saved.rooms.lower.drawing.lengths,lower.lengths);assert.equal(saved.rooms.lower.area,j.rooms.lower.area);assert.deepEqual(saved.quotes,j.quotes);assert.deepEqual(saved.lines,j.lines);
  result=save({jobId:'house',visitId:'m',version:E.token(saved),roomKey:'upper',drawing:saved.rooms.upper.drawing},u);saved=app.store.getDoc('jobs/house').data;assert.equal(saved.rooms.upper.area,9);assert.equal(result.details.rooms.find(r=>r.key==='lower').drawing.stairs[0].count,13);
  const html=V.render(saved,app.rules);for(const label of ['Ground floor','First floor','Second floor','<h2>Stairs</h2>'])assert.ok(html.includes(label));assert.equal((html.match(/data-stair="0"/g)||[]).length,1);
  const customer=V.render(saved,app.rules,{customer:true});assert.doesNotMatch(customer,/3\.00|0\.90|0\.25|data-stair/);
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('standalone stairs save and produce a customer plan without a landing outline',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stairs-only-')),app=create({env:{DATA_DIR:dir,SESSION_PEPPER:'test'},log:()=>{},pollMs:3600000});try{
  const j={status:'open',pre:{m:{kind:'measure',status:'booked'}},rooms:{}};app.store.setDoc(docPath('jobs/steps'),j);
  const save=require('../lib/estimator-drawing').make({st:app.store,allowed:()=>true,visitJob:()=>({}),L:app.rules,now:Date.now,broadcast:()=>{}});
  save({jobId:'steps',visitId:'m',version:E.token(j),roomKey:'survey_steps',name:'Ground to first stairs',drawing:{level:'stairs',stairs:[stairs()]}},{id:'e',name:'Estimator',role:'estimator'});
  const saved=app.store.getDoc('jobs/steps').data,r=saved.rooms.survey_steps;assert.equal(r.hsl.stairs.n,13);assert.equal(r.hsl.landing.on,false);assert.equal(r.area,2.93);
  assert.ok(require('../lib/customer-floor-plan').issue(app.store,saved,app.rules,'https://example.test',Date.now));
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});

