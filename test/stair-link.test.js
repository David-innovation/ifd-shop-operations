'use strict';
/* The staircase is entered once, at one landing, and linked to the landing at the other end. The plan must show
   the flight starting on the bottom landing's stair wall and finishing exactly on the top landing's stair wall. */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../server'),{docPath}=require('../lib/store'),E=require('../lib/estimator-details'),D=require('../lib/room-drawing'),V=require('../lib/job-layout');
/* the hall and top landing from the bungalow measuring challenge, as drawn on the live system (the top landing's left wall corrected from 1.50 to 1.35 so the outline closes) */
const hall=()=>({level:'ground',closed:true,points:[{x:900,y:25},{x:900,y:650},{x:450,y:650},{x:450,y:450},{x:150,y:450},{x:150,y:325},{x:450,y:325},{x:450,y:25}],lengths:[3.9,1.3,1.1,1,0.5,1,2.3,1.3],doors:[{id:'front',wall:1,t:.66,width:.95,offset:null,bar:'no',entrance:true}],stairs:[{kind:'straight',name:'Stairs 1',count:12,width:.85,tread:25,riser:20,x:0,y:0}],stairJoin:{wall:5,t:.61}});
const top=()=>({level:'first',closed:true,points:[{x:75,y:400},{x:75,y:50},{x:950,y:50},{x:950,y:275},{x:325,y:275},{x:325,y:400}],lengths:[1.35,2.3,1,1.35,.35,.95],doors:[],stairs:[],stairJoin:{wall:5,t:.82}});
function setup(rooms){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stair-link-')),app=create({env:{DATA_DIR:dir,SESSION_PEPPER:'test'},log:()=>{},pollMs:3600000});app.store.setDoc(docPath('jobs/house'),{status:'open',pre:{m:{kind:'measure',status:'booked'}},rooms,quotes:{},lines:{}});const save=require('../lib/estimator-drawing').make({st:app.store,allowed:()=>true,visitJob:()=>({}),L:app.rules,now:Date.now,broadcast:()=>{}}),u={id:'e',role:'estimator',name:'Davy'};return {app,dir,save:(roomKey,drawing,extra={})=>save({jobId:'house',visitId:'m',version:E.token(app.store.getDoc('jobs/house').data),roomKey,drawing,...extra},u),job:()=>app.store.getDoc('jobs/house').data,done:()=>{app.close();fs.rmSync(dir,{recursive:true,force:true});}};}
const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

test('stairs entered on the hall and linked from the top landing meet both landings exactly',()=>{
 const t=setup({hall:{name:'Hall',drawing:D.clean(hall()),spec:{floor:'carpet'}},top:{name:'Top landing',drawing:D.clean(top()),spec:{floor:'carpet'}}});
 try{
  let r=t.save('hall',hall());assert.ok(!r.draft);assert.equal(r.warning,'');assert.equal(t.job().rooms.hall.drawing.stairTo,'');
  r=t.save('top',{...top(),stairTo:'hall'});assert.ok(!r.draft);assert.equal(r.warning,'');
  const j=t.job();assert.equal(j.rooms.top.drawing.stairTo,'hall');assert.equal(j.rooms.hall.drawing.stairTo,'top');assert.equal(j.rooms.hall.drawing.stairDirection,'up');assert.equal(j.rooms.top.drawing.stairDirection,'down');
  assert.equal(j.rooms.hall.hsl.stairs.n,12);assert.equal(j.rooms.top.drawing.stairs.length,0,'the staircase is counted once');
  const W=V.world(j,t.app.rules),f=W.flights[0];assert.equal(W.flights.length,1);assert.equal(f.owner.r.k,'hall');assert.equal(f.other.r.k,'top');
  const start=W.point(f.owner,D.joinPose(f.owner.v,j.rooms.hall.drawing.stairJoin).point),end=W.point(f.other,D.joinPose(f.other.v,j.rooms.top.drawing.stairJoin).point);
  assert.ok(near(f.parts[0].entry,start)<.01,'flight starts on the hall stair wall');assert.ok(near(f.parts.at(-1).exit,end)<.01,'flight finishes on the top landing stair wall');
  assert.ok(Math.abs(near(f.parts[0].entry,f.parts.at(-1).exit)-3)<.01,'12 treads of 25cm is a 3m run');
  const html=V.render(j,t.app.rules);assert.match(html,/12 stairs up to Top landing/);assert.match(html,/12 stairs down to Hall/);assert.doesNotMatch(html,/Check the staircase/);
  r=t.save('hall',t.job().rooms.hall.drawing);assert.equal(t.job().rooms.hall.drawing.stairTo,'top','re-saving the hall keeps the link');assert.equal(t.job().rooms.top.drawing.stairTo,'hall');
 }finally{t.done();}
});

test('a top landing can choose the floor of a hall that has none, and a double-entered staircase still saves without linking',()=>{
 const h=hall();h.level='';const t=setup({hall:{name:'Hall',drawing:D.clean(h),spec:{floor:'carpet'}},top:{name:'Top landing',drawing:D.clean(top()),spec:{floor:'carpet'}}});
 try{
  let r=t.save('top',{...top(),stairTo:'hall'},{otherLevel:'ground'});assert.equal(r.warning,'');assert.equal(t.job().rooms.hall.drawing.level,'ground');assert.equal(t.job().rooms.hall.drawing.stairTo,'top');
  const twice={...top(),stairTo:'hall',stairs:hall().stairs};r=t.save('top',twice);assert.ok(!r.draft,'the room plan is saved, not parked as a draft');assert.match(r.warning,/not linked yet: Enter this staircase once/);
  const j=t.job();assert.equal(j.rooms.top.drawing.stairTo,'');assert.equal(j.rooms.top.drawing.stairs.length,1);assert.equal(j.rooms.hall.drawing.stairTo,'');
 }finally{t.done();}
});

test('a link with no steps at either end is dropped quietly, and the drawing editor keeps the link when saving',()=>{
 const h=hall();h.stairs=[];const t=setup({hall:{name:'Hall',drawing:D.clean(h),spec:{floor:'carpet'}},top:{name:'Top landing',drawing:D.clean(top()),spec:{floor:'carpet'}}});
 try{const r=t.save('top',{...top(),stairTo:'hall'});assert.equal(r.warning,'');assert.equal(t.job().rooms.top.drawing.stairTo,'');assert.equal(t.job().rooms.hall.drawing.stairTo,'');}finally{t.done();}
 const editor=fs.readFileSync(path.join(__dirname,'../public/room-drawing-editor.js'),'utf8');assert.doesNotMatch(editor,/stairTo:'',stairDirection:''\}\}/);assert.match(editor,/otherLevel\}\)/);assert.match(editor,/function linkTo\(/);
});

test('the estimator\'s order: hall steps entered with no start wall and no floors set, landing linked later, start wall tapped last',()=>{
 const bare=()=>{const h=hall();delete h.stairJoin;h.level='';return h;};
 const t=setup({hall:{name:'Entrance hall',drawing:D.clean(bare()),spec:{floor:'carpet'}},top:{name:'First-floor landing',drawing:D.clean({...top(),level:'',stairJoin:null}),spec:{floor:'carpet'}}});
 try{
  let r=t.save('hall',bare());assert.ok(!r.draft);
  r=t.save('top',{...top(),stairTo:'hall'},{otherLevel:'ground'});assert.ok(!r.draft,r.warning);
  let j=t.job();assert.equal(j.rooms.top.drawing.stairTo,'hall');assert.equal(j.rooms.hall.drawing.stairTo,'top');assert.equal(j.rooms.hall.drawing.level,'ground');assert.equal(j.rooms.hall.drawing.stairDirection,'up');
  let w=V.world(j,t.app.rules);assert.ok(w.warnings.some(x=>/Entrance hall: tap the wall where the stairs start/.test(x)),'the plan says what is missing');
  r=t.save('hall',{...bare(),level:'ground',stairTo:'top',stairJoin:{wall:5,t:.61}});assert.ok(!r.draft,r.warning);
  j=t.job();assert.equal(j.rooms.hall.drawing.stairTo,'top','tapping the start wall keeps the link');assert.equal(j.rooms.top.drawing.stairTo,'hall');
  w=V.world(j,t.app.rules);assert.equal(w.flights.length,1);assert.deepEqual(w.warnings,[]);
 }finally{t.done();}
});
