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
test('a laminate area is offered beading or skirting removal, never grippers; a carpet keeps its grippers',()=>{
 const r=rig({rooms:[],choices,also:[]});
 try{
  const L=r.app.rules,lam=Array.from(L.briefExtrasFor('laminate')),carpet=Array.from(L.briefExtrasFor('carpet')),sheet=Array.from(L.briefExtrasFor('sheet'));
  assert.ok(lam.includes('Beading')&&lam.includes('Skirting removal')&&lam.includes('Underlay')&&!lam.includes('Grippers'));
  assert.ok(carpet.includes('Grippers')&&carpet.includes('Underlay')&&!carpet.includes('Beading')&&!carpet.includes('Skirting removal'));
  assert.ok(!sheet.includes('Grippers')&&!sheet.includes('Beading')&&!sheet.includes('Underlay')&&sheet.includes('Door bars'));
  for(const k of ['wood','vinyl'])assert.ok(!Array.from(L.briefExtrasFor(k)).includes('Grippers')&&Array.from(L.briefExtrasFor(k)).includes('Beading'));
  assert.ok(!Array.from(L.briefExtrasFor('vinyl')).includes('Underlay'),'vinyl is never offered underlay');
 }finally{r.close();}
});
test('which underlay and which colour of door bar the shop chose reach the job, the estimator and the room that gets priced',()=>{
 const gold={id:'gid://shopify/ProductVariant/901',title:'Gold 5mm underlay',cov:15,pack:39.99};
 const r=rig({rooms:[{name:'Hall',want:'carpet',also:['Underlay','Grippers','Door bars'],underlayGrade:'12',barColour:'BBK'},{name:'Bedroom 2',want:'lam',also:['Underlay','Beading','Door bars'],underlayProduct:gold,barColour:'C'},{name:'Kitchen',want:'lam',also:['Skirting removal']},{name:'Study',want:'lam',also:['Underlay'],underlayGrade:'99',barColour:'NOPE',underlayProduct:{id:5,title:'x'}}],choices,also:['Underlay','Grippers','Beading','Skirting removal','Door bars']});
 try{
  const packet=r.prepare(),hall=r.room('Hall'),bed=r.room('Bedroom 2'),kitchen=r.room('Kitchen'),study=r.room('Study');
  assert.deepEqual([hall.underlayGrade,hall.barColour,hall.spec.gripper],['12','BBK',true]);
  assert.deepEqual([bed.spec.floor,bed.spec.underlay,bed.spec.beading,bed.spec.gripper,bed.barColour],['flooring',true,true,undefined,'C']);assert.deepEqual(bed.underlayProduct,gold);
  assert.deepEqual([kitchen.spec.skirting,kitchen.spec.beading,kitchen.spec.underlay],[true,false,false],'skirting off means no beading; the estimator measures the length');
  assert.deepEqual([study.underlayGrade,study.barColour,study.underlayProduct,study.spec.beading],[undefined,undefined,undefined,undefined],'values the system does not know are not carried, and beading is left for the measure to settle');
  assert.equal(r.app.rules.briefLine(r.get()),'Hall: Cormar Apollo Plus — Silver (underlay: Superior 12mm, grippers, door bars: Brushed Black); Bedroom 2: Kensington Oak 8mm Laminate (underlay: Gold 5mm underlay, beading, door bars: Chrome); Kitchen: Kensington Oak 8mm Laminate (skirting removal); Study: Kensington Oak 8mm Laminate (underlay: x)');
  /* the priced underlay follows the room's own choice */
  const groups=Array.from(r.app.rules.roomUnderlays(r.get(),{})).map(g=>g.title).sort();assert.deepEqual(groups,['Choose flooring underlay','Gold 5mm underlay','Superior 12mm']);
  /* the estimator's phone is told what was asked for, area by area */
  const asked=Object.fromEntries(E.editable(r.get(),r.app.rules).rooms.map(x=>[x.name,Array.from(x.asked).join(', ')]));
  assert.equal(asked['Hall'],'Underlay: Superior 12mm, Grippers, Door bars: Brushed Black');assert.equal(asked['Bedroom 2'],'Underlay: Gold 5mm underlay, Beading, Door bars: Chrome');assert.equal(asked['Kitchen'],'Skirting removal');assert.equal(packet.ok,true);
 }finally{r.close();}
});
test('a measure booked for tomorrow does not put a red time-slot warning in front of the shop; whoever gives the slot still sees it',()=>{
 const r=rig({rooms:[],choices,also:[]});
 try{
  const L=r.app.rules,today=L.todayISO(),job={status:'open',type:'Fitting',customer:{name:'A'},rooms:{},lines:{},pre:{v1:{n:1,kind:'measure',who:'Davy Snr',date:L.addDays(today,1),status:'booked',at:new Date().toISOString()}}};
  const texts=ctx=>Array.from(L.warningsOf(job,today,{},ctx)).map(w=>w.text).join(' | ');
  assert.doesNotMatch(texts({jobs:[job],noSlots:true}),/Arrival time not confirmed/);
  assert.match(texts({jobs:[job],noSlots:false}),/Arrival time not confirmed for the measure/);
 }finally{r.close();}
});
test('SPC has its underlay on the back: no underlay reaches the room, whatever the booking carried',()=>{
 const spc={k:'spc',title:'Hazelnut Oak Click 30 Herringbone Waterproof Vinyl',type:'Waterproof Click Vinyl',unit:'packs'},gold={id:'gid://shopify/ProductVariant/901',title:'Gold 5mm underlay',cov:15,pack:39.99};
 const r=rig({rooms:[{name:'Kitchen',want:'spc',also:['Underlay','Beading'],underlayProduct:gold},{name:'Dining room',want:'lam',also:['Underlay','Beading'],underlayProduct:gold}],choices:choices.concat([spc]),also:['Underlay','Beading']});
 try{
  const L=r.app.rules;
  assert.equal(L.noUnderlayFor(spc),true);assert.equal(L.noUnderlayFor({title:'Heritage Oak 6.5mm Unilin Straight Waterproof Click Vinyl',type:'LVT Flooring'}),true);assert.equal(L.noUnderlayFor({title:'Oak plank',type:'laminate flooring',integratedUnderlay:true}),true);
  assert.equal(L.noUnderlayFor(choices[1]),false,'a laminate still takes underlay');assert.equal(L.noUnderlayFor(choices[0]),false,'so does a carpet');assert.equal(L.noUnderlayFor(null),false);
  r.prepare();const kitchen=r.room('Kitchen'),dining=r.room('Dining room');
  assert.deepEqual([kitchen.spec.floor,kitchen.spec.underlay,kitchen.spec.beading,kitchen.underlayProduct],['flooring',false,true,undefined]);
  assert.deepEqual([dining.spec.underlay,dining.spec.beading],[true,true]);assert.deepEqual(dining.underlayProduct,gold);
 }finally{r.close();}
});
test('booking extras: moving furniture is left to the measure, and a new build is carried to the job and the estimator',()=>{
 const r=rig({newBuild:true,rooms:[{name:'Lounge',want:'carpet',also:['Underlay','Grippers','Door bars'],underlayGrade:'12',barColour:'C'}],choices,also:['Underlay','Grippers','Door bars']});
 try{
  const L=r.app.rules;
  for(const k of ['carpet','laminate','wood','vinyl','sheet','other',''])assert.ok(!Array.from(L.briefExtrasFor(k)).includes('Furniture to move'),k+' is not offered furniture at the booking');
  assert.ok(Array.from(L.BRIEF_ALSO).includes('Furniture to move'),'an older booking that had it still reads back');
  assert.equal(L.briefOf(r.get()).newBuild,true);assert.equal(L.briefOf({brief:{rooms:[]}}).newBuild,false);
  assert.equal(L.briefLine(r.get()),'New build. Lounge: Cormar Apollo Plus — Silver (underlay: Superior 12mm, grippers, door bars: Chrome)');
  r.prepare();assert.equal(E.editable(r.get(),L).newBuild,true);
 }finally{r.close();}
});
