'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create}=require('../server'),{docPath}=require('../lib/store');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
const house=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/two-floor-house.json'),'utf8'));
const auto=require('../lib/auto-cutting').make({L,now:()=>Date.parse('2026-12-10T22:00:00Z')});
const goods={lam:{cov:1.355,pack:28.45},cpt:{ppm:22.99}};

test('a measured two-floor house gets its carpet plan by itself: turned rooms, stairs in the offcuts, flooring left out',()=>{
 const j={...house(),id:'house'},r=auto.refresh(j);
 assert.ok(r&&r.patch.cuttingApproval,'a plan is made');
 const job={...j,...r.patch},a=job.cuttingApproval;
 assert.equal(a.auto,true);assert.equal(a.area,52);assert.equal(a.baselineArea,65.2);
 assert.deepEqual([...a.plan.turned].sort(),['Bedroom 1','Landing and stairs landing']);
 assert.ok(a.plan.bins.every(b=>b.w===400&&b.usable===396),'a 4 m roll is planned as 3.96 m so the maker\'s tolerance never eats the allowance');
 assert.ok(a.plan.bins.every(b=>b.pieces.every(p=>p.x+p.w<=396)));
 const pieces=a.plan.bins.flatMap(b=>b.pieces);
 assert.equal(pieces.filter(p=>/stair \d+$/.test(p.name)).length,13);
 assert.ok(pieces.filter(p=>/stair \d+$/.test(p.name)).every(p=>!p.turned&&p.pile==='down'),'stairs never turn');
 assert.ok(!pieces.some(p=>/Hall|Living|Kitchen/.test(p.name)),'laminate rooms are not cut off the carpet roll');
 assert.equal(L.cuttingApproved(job),true);
 assert.equal(auto.refresh(job),null,'nothing to do until the measure changes');
 const cat=L.catalogue(job,{},goods,{underlay:'10'});
 assert.equal(cat.carpet.amount,1195.48,'the quote is priced on the plan, 52 m² × £22.99');
 assert.match(r.text,/13\.20m² less than cutting room by room/);
 const both=house();both.brief.choices.find(c=>c.k==='cpt').widths=[4,5];const w5=auto.refresh({...both,id:'h5'}).patch.cuttingApproval;
 assert.equal(w5.area,48,'when the carpet also comes 5 m wide and that is cheaper, the plan uses it');assert.ok(w5.plan.bins.every(b=>b.w===500));
});

test('patterned carpet, a hand-made plan, a set pile direction and an already priced job are left alone',()=>{
 const p=house();p.brief.choices.find(c=>c.k==='cpt').title='Tartan check carpet';
 const r=auto.refresh({...p,id:'x'});assert.ok(r&&!r.patch.cuttingApproval);assert.match(r.patch.cuttingAuto.note,/Patterned carpet/);
 assert.equal(auto.refresh({...house(),id:'x',cuttingSpec:{widths:[4],pattern:'plain'}}),null);
 assert.equal(auto.refresh({...house(),id:'x',quotes:{q1:{n:1,at:'2026-12-01',lines:[{label:'Carpet',price:1}],total:1}}}),null);
 assert.equal(auto.refresh({...house(),id:'x',accepted:{q:'q1'}}),null);
 const fixedJob=house(),b2=Object.values(fixedJob.rooms).find(r=>r.name==='Bedroom 2');b2.spec.dir='wid';
 const f=auto.refresh({...fixedJob,id:'x'});assert.ok(f.patch.cuttingApproval);
 assert.equal(f.patch.cuttingApproval.plan.bins.flatMap(b=>b.pieces).find(p=>p.name==='Bedroom 2').turned,true,'a room set to run across stays across');
 const allDown=house();for(const r of Object.values(allDown.rooms))if(r.spec?.floor==='carpet'&&r.drawing)r.drawing.direction='down';
 /* every room forced to run down: the 4.6 m bedroom cannot come off a 4 m roll in one piece, so it is joined, not held back */
 const g=auto.refresh({...allDown,id:'x'}),gp=g.patch.cuttingApproval.plan,bed=gp.joins.find(j=>j.name==='Bedroom 1'),all=gp.bins.flatMap(b=>b.pieces);
 assert.ok(bed&&bed.strip&&bed.strip.pieces<=2,'a 4.6 m room forced to run down is joined, with the strip in one or two pieces');
 assert.ok(all.every(p=>!p.turned&&p.pile==='down'),'nothing is turned, so the pile runs the same way in the main piece and the strip');
 assert.ok(all.filter(p=>p.join).every(p=>p.w<=396),'every joined piece comes off the usable width of the 4 m roll');
 assert.match(g.text,/Wider than the roll, so joined with the pile the same way: .*Bedroom 1/);assert.ok(g.patch.cuttingAuto.joined.some(x=>/Bedroom 1/.test(x)));
 /* a job that was held back for a room wider than the roll is planned again now that such rooms are joined */
 const held={...allDown,id:'x',cuttingAuto:{key:g.patch.cuttingAuto.key,at:'2026-12-01T10:00:00Z',note:'A piece is missing measurements, too wide, or has a duplicate label. Review it manually.'}};
 assert.ok(auto.refresh(held).patch.cuttingApproval);assert.equal(auto.refresh({...held,cuttingAuto:{...held.cuttingAuto,note:'Patterned carpet: the shop plans these cuts by hand so the pattern lines up.'}}),null);
});

test('a measure change replaces the automatic plan; the background loop writes it to the job',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-autocut-')),app=create({env:{DATA_DIR:dir,SESSION_PEPPER:'test'},log:()=>{},pollMs:3600000});
 try{const d=docPath('jobs/house');app.store.setDoc(d,house());
  app.commands.planCuts('house');let j=app.store.getDoc(d.path).data;
  assert.equal(j.cuttingApproval.area,52);assert.equal(j.cuttingSpec.auto,true);assert.equal(app.rules.cuttingApproved(j),true);
  assert.match(Object.values(j.log).at(-1).text,/Cutting plan made automatically: 52\.00m²/);
  const bed=Object.keys(j.rooms).find(k=>j.rooms[k].name==='Bedroom 3');
  app.store.updateDoc(d,{rooms:{[bed]:{len:3.2,drawing:{lengths:[2.2,3.2,2.2,3.2]}}}});
  j=app.store.getDoc(d.path).data;assert.equal(app.rules.cuttingApproved(j),false,'the old plan no longer matches');
  app.commands.planCuts('house');j=app.store.getDoc(d.path).data;
  assert.equal(app.rules.cuttingApproved(j),true);assert.equal(j.cuttingAuto.note,undefined);assert.equal(typeof j.cuttingAuto.area,'number');
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('gripper, door bars and underlay come out exact from the room drawings',()=>{
 const j={...house(),id:'house'},p=L.pricingOf(j);
 const need=L.gripperNeed(p,1.52);
 assert.equal(need.metres,67.14,'walls less doorways and the stair head, plus two strips a stair');
 assert.equal(need.lengths,45,'stair strips whole, wall gripper fills their offcuts');
 const cat=L.catalogue(j,{},goods,{underlay:'10'});assert.equal(cat.gripper.needQty,45);assert.match(cat.gripper.text,/Measured from the room plans: 67\.14 m/);
 const doors=L.doorways(j);
 assert.equal(doors.filter(x=>x.kind==='cc').length,3);assert.equal(doors.filter(x=>x.kind==='ff').length,2);
 assert.ok(doors.every(x=>x.width>0));assert.ok(doors.some(x=>x.where==='Landing and stairs to Bedroom 1'));
 const give=L.giveOut(j,null),row=w=>give.find(r=>r.what.startsWith(w));
 assert.equal(row('Gripper').give,'45 lengths of 1.52 m');
 assert.equal(row('Underlay · Super Soft').give,'38.81 m²');assert.match(row('Underlay · Super Soft').how,/28\.40 m off a 1\.37 m wide roll/);
 assert.equal(row('Door bar · Carpet to carpet').give,'3');assert.equal(row('Door bar · Flooring to flooring').give,'2');
 assert.equal(L.packStrips([{part:'stairs',len:0.9},{part:'stairs',len:0.9},{part:'wall',len:1.2}],1.52).lengths,2,'two 0.62 m offcuts cover a 1.2 m wall');
});

test('the warehouse print starts with the pick sheet and the fitter sees the same exact amounts, never prices',()=>{
 const j={...house(),id:'house'},r=auto.refresh(j),job={...j,...r.patch};
 const html=require('../lib/cutting-print').render(job,{giveOut:L.giveOut(job,null)});
 assert.match(html,/Pick sheet/);assert.match(html,/Planned automatically by Floor Pilot/);assert.match(html,/45 lengths of 1\.52 m/);assert.match(html,/Landing and stairs stairs \d+–\d+/);
 const f=require('../lib/fitter-details').details(job,L);
 assert.ok(f.giveOut.some(x=>x.what==='Gripper'&&x.give==='45 lengths of 1.52 m'));
 assert.doesNotMatch(JSON.stringify(f.giveOut),/£/);
 assert.match(f.cuttingPlan.notes,/Planned automatically by Floor Pilot/);
});
