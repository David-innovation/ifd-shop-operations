'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8')),E=require('../lib/cutting-engine'),plain=x=>JSON.parse(JSON.stringify(x));
/* JOINS. A carpet that only comes 4 m wide, in a room wider than that both ways round, is joined: a full-width main
   piece and a side strip with the pile the same way, the strip in one piece or two, three only as a last resort. */
const spec={material:'Sirius',pattern:'plain',sameBatch:true,pileConfirmed:true,widths:[4]};
const SH=require('../lib/cutting-shapes'),pieces=r=>r.bins.flatMap(b=>b.pieces),hit=(a,c)=>a.x<c.x+c.w&&c.x<a.x+a.w&&a.y<c.y+c.l&&c.y<a.y+a.l;
/* nothing off the roll and no two pieces cut from the same carpet (a shaped piece is checked on its real outline) */
const noOverlap=r=>{for(const b of r.bins)for(const a of b.pieces){assert.ok(a.x>=0&&a.y>=0&&a.x+a.w<=b.usable&&a.y+a.l<=b.l,a.name+' is on the roll');for(const c of b.pieces)if(c!==a)assert.ok(!SH.absolute(a).some(x=>SH.absolute(c).some(y=>hit(x,y))),a.name+' overlaps '+c.name);}};
const jobOf=rooms=>({cuttingSpec:spec,brief:{choices:[{k:'c',title:'Sirius',w:4,widths:[4],unit:'m'}]},rooms:Object.fromEntries(Object.entries(rooms).map(([k,r])=>[k,{status:'verified',want:'c',...r,spec:{floor:'carpet',...(r.spec||{})}}]))});

test('a room that fits the roll one way round is never joined',()=>{
 const p=L.carpetPlan(5,3.9,{widths:[4]});assert.equal(p.joined,false);assert.equal(p.best.join,undefined);assert.equal(p.best.cut,5.1);
 const turned=L.carpetPlan(3.9,5,{widths:[4]});assert.equal(turned.joined,false);
 assert.equal(L.carpetPlan(5,4.6,{widths:[4,5]}).joined,false,'the 5 m roll is used when the carpet comes in it');assert.equal(L.carpetPlan(5,4.6,{widths:[4,5]}).best.rollW,5);
 const r=E.plan({...spec,pieces:[{id:'a',name:'Lounge',width:3.9,length:5.1,source:'a'}]});assert.equal(r.joins,undefined);assert.equal(r.area,20.4);
 const way=E.forJob(jobOf({a:{name:'Lounge',len:5,wid:3.8}}));assert.equal(way.blocked,undefined);assert.equal(way.joins,undefined);
 /* 4.6 m one way and 3.5 m the other: turned to run across, not joined */
 const turn=E.forJob(jobOf({a:{name:'Lounge',len:3.5,wid:4.6}}));assert.equal(turn.blocked,undefined);assert.equal(turn.joins,undefined);assert.deepEqual(turn.turned,['Lounge']);
});
test('wider than the roll both ways: a full-width main piece and a side strip, the strip in two pieces when that saves carpet',()=>{
 const p=L.carpetPlan(5,4.6,{widths:[4],dir:'len'});assert.equal(p.fits,true);assert.equal(p.joined,true);assert.equal(p.tight,false);
 assert.deepEqual(plain(p.best.join),{drops:1,mainCut:5.1,fillW:0.7,pieces:2,pieceLen:2.6,fillCut:2.6,perRow:2,seams:1,cross:1});
 assert.equal(p.best.cut,7.7);assert.equal(p.best.sq,30.8);assert.equal(p.best.rollW,4);
 assert.equal(L.joinText(p.best),'Joined: main piece 4.00 × 5.10 m, plus a side strip 0.70 m wide in 2 pieces, each 2.60 m long. Pile runs the same way as the main piece.');
 const cuts=plain(L.joinCuts(p.best));assert.equal(cuts.length,2);assert.equal(cuts[0].len,5.1);assert.equal(cuts[1].len,2.6);assert.match(cuts[1].note,/never turn a strip/);assert.match(cuts[1].note,/Includes 10 cm for each seam/);
 /* left to run either way, the way round that takes least carpet is joined */
 const any=L.carpetPlan(5,4.6,{widths:[4]});assert.equal(any.joined,true);assert.equal(any.best.sq,28.4);assert.equal(any.best.across,5);
 /* one piece when two would save nothing: a strip too wide for two to sit side by side on the roll */
 const wideStrip=L.carpetPlan(5,6.4,{widths:[4],dir:'len'});assert.equal(wideStrip.best.join.fillW,2.5);assert.equal(wideStrip.best.join.pieces,1);
 /* a short strip goes in whole, and a sliver is never cut */
 const short=L.carpetPlan(1.3,4.7,{widths:[4],dir:'len'});assert.equal(short.best.join.pieces,1);
 const sliver=L.carpetPlan(5,4.02,{widths:[4],dir:'len'});assert.equal(sliver.best.join.fillW,0.3,'a strip is at least 30 cm wide');
 /* joins can be switched off for a caller that wants the old answer */
 assert.equal(L.carpetPlan(5,4.6,{widths:[4],join:false}).fits,false);
});
test('one piece always comes first: a whole strip down the side of two rooms beats two pieces at the same carpet',()=>{
 const rooms=[{id:'lounge',name:'Lounge',width:4.7,length:5.1,source:'lounge',fixed:true},{id:'bed',name:'Bedroom 1',width:3.1,length:3.5,source:'bed'},{id:'bed2',name:'Bedroom 2',width:2.7,length:3.3,source:'bed2'}];
 const r=E.plan({...spec,pieces:rooms});assert.equal(r.blocked,undefined);noOverlap(r);
 assert.equal(r.joins[0].strip.pieces,1,'the strip stays in one piece');assert.equal(r.area,47.6,'and takes no more carpet than two pieces would: 11.90 m off the roll');
 const cut=r.bins.find(b=>b.pieces.some(p=>p.join&&p.join.role==='strip')),strip=cut.pieces.find(p=>p.join&&p.join.role==='strip');
 assert.equal(cut.together,true);assert.equal(cut.l,680,'both bedrooms come off as one length');assert.equal(cut.pieces.map(p=>p.name).sort().join(' | '),'Bedroom 1 | Bedroom 2 | Lounge join strip');
 assert.equal(strip.w,84);assert.equal(strip.l,510);assert.equal(strip.pile,'down');assert.ok(!strip.turned);assert.equal(r.pieceCount,4);assert.equal(r.bins.map(b=>b.id).join(','),'CUT 1,CUT 2');
 assert.match(r.joinNotes,/plus a join strip 0\.84 m wide in one piece/);assert.match(r.joinNotes,/comes off in one piece before those rooms are cut apart/);
 const html=require('../lib/cutting-print').render({ref:'M-TEST',rooms:{lounge:{name:'Lounge'},bed:{name:'Bedroom 1'},bed2:{name:'Bedroom 2'}},customer:{name:'ZZ'},cuttingApproval:{plan:r,at:'2026-12-12T10:00:00Z',byName:'Test',signature:r.signature}});
 assert.match(html,/Keep this length whole until the join strip is off\./);
 /* on its own the same lounge is split: one piece would take 2.5 m more off the roll */
 const alone=E.plan({...spec,pieces:[rooms[0]]});assert.equal(alone.joins[0].strip.pieces,2);assert.equal(alone.area,30.8);
 /* beside one bedroom that is too short, the roll is run on rather than the strip being cut in two */
 const one=E.plan({...spec,pieces:[rooms[0],{id:'b',name:'Bedroom',width:3.0,length:4.0,source:'b'}]});noOverlap(one);assert.equal(one.joins[0].strip.pieces,1);assert.equal(one.area,40.8);
 /* the room-by-room rule keeps one piece too unless two saves half a metre of roll */
 assert.equal(L.carpetPlan(5,6.4,{widths:[4],dir:'len'}).best.join.pieces,1);assert.equal(L.carpetPlan(5,4.6,{widths:[4],dir:'len'}).best.join.pieces,2);
});
test('three pieces is a last resort: never planned unless a person allows it, and never more than three',()=>{
 const two=L.carpetPlan(7,4.6,{widths:[4],dir:'len'});assert.equal(two.best.join.pieces,2);
 const three=L.carpetPlan(7,4.6,{widths:[4],dir:'len',joinPieces:3});assert.equal(three.best.join.pieces,3);assert.ok(three.best.sq<two.best.sq);assert.match(L.joinCuts(three.best)[1].note,/Three pieces: last resort, agreed by the shop/);
 assert.equal(L.carpetPlan(7,4.6,{widths:[4],dir:'len',joinPieces:9}).best.join.pieces,3,'asking for more than three still gives three at most');
 const base={id:'a',name:'Lounge',width:4.7,length:7.1,source:'a'};
 const e2=E.plan({...spec,pieces:[base]}),e3=E.plan({...spec,pieces:[{...base,joinPieces:3}]});
 assert.equal(e2.joins[0].strip.pieces,2);assert.equal(e3.joins[0].strip.pieces,3);assert.ok(e3.area<e2.area);assert.match(e3.joinNotes,/three pieces: last resort, agreed by the shop/);
 assert.equal(pieces(E.plan({...spec,pieces:[{...base,joinPieces:8}]})).filter(p=>p.join?.role==='strip').length,3);
 /* the room's own setting carries the say-so into the plan, and into the plan's key so the plan is redone */
 const job=n=>jobOf({a:{name:'Lounge',len:7,wid:4.6,spec:{dir:'len',...(n?{joinPieces:n}:{})}}});
 assert.equal(E.forJob(job()).joins[0].strip.pieces,2);assert.equal(E.forJob(job(3)).joins[0].strip.pieces,3);assert.notEqual(L.cuttingInputKey(job()),L.cuttingInputKey(job(3)));
 const before={...job(),rooms:{a:{...job().rooms.a,spec:{floor:'carpet',dir:'len'}}}};assert.ok(!L.cuttingInputKey(before).includes('join3'),'a room with no say-so keeps the plan key it always had');
});
test('the cutting plan joins the room on the usable width of the roll, with the pile the same way in every piece',()=>{
 const r=E.plan({...spec,pieces:[{id:'a',name:'Lounge',width:4.7,length:5.1,source:'a'}]});
 assert.equal(r.blocked,undefined);assert.equal(r.area,30.8);noOverlap(r);
 const all=pieces(r),main=all.find(p=>p.join.role==='main'),strips=all.filter(p=>p.join.role==='strip');
 assert.equal(main.name,'Lounge main piece');assert.equal(main.w,396);assert.equal(main.l,510);assert.equal(main.id,'a','the main piece keeps the room’s own label');
 assert.equal(strips.length,2);assert.deepEqual(strips.map(p=>p.name),['Lounge join strip 1 of 2','Lounge join strip 2 of 2']);
 assert.ok(strips.every(p=>p.w===84&&p.l===260),'4.70 − 3.96 + 10 cm for the seam, and 5.10 + 10 cm for the end seam, halved');
 assert.ok(all.every(p=>p.pile==='down'&&!p.turned&&p.source==='a'),'pile down the roll in every piece, and every piece belongs to the room');
 assert.deepEqual(r.joins,[{id:'a',name:'Lounge',drops:1,mainWidth:396,strip:{width:84,length:510,pieces:2,each:260,side:'far'},seamCm:10}]);
 assert.match(r.notes,/JOINS\. Lounge: main piece the full width of the roll, plus a join strip 0\.84 m wide in 2 pieces, each 2\.60 m long, laid end to end\./);assert.match(r.notes,/never turn a join strip/);
 /* turned to run across, the whole room turns together: main piece and strip still share one pile direction */
 const way=E.forJob(jobOf({a:{name:'Lounge',len:5,wid:4.6,spec:{dir:'wid'}}}));
 assert.equal(way.blocked,undefined);const turned=pieces(way);assert.ok(turned.length>=2);assert.ok(turned.every(p=>p.turned===true&&p.pile==='across'),'a turned room turns every one of its pieces');
 /* the strip drops into another room's offcut when it fits there, rather than being split */
 const two=E.plan({...spec,pieces:[{id:'a',name:'Lounge',width:4.7,length:5.1,source:'a'},{id:'b',name:'Bedroom',width:3.1,length:5.0,source:'b'}]});noOverlap(two);
 assert.equal(two.area,40.8);assert.equal(two.joins[0].strip.pieces,1);assert.equal(two.bins.length,2);
 /* the plan's key is the room as measured, so an approved plan still matches */
 const again=E.plan({...spec,pieces:[{id:'a',name:'Lounge',width:4.7,length:5.1,source:'a'}]});assert.equal(again.signature,r.signature);assert.match(r.signature,/^[0-9a-f]{64}$/);
});
test('a room more than two rolls wide, an L-shaped hall and stairs',()=>{
 const big=E.plan({...spec,pieces:[{id:'a',name:'Hall',width:8.6,length:9.1,source:'a'}]});noOverlap(big);
 assert.equal(big.joins[0].drops,2);assert.deepEqual(pieces(big).filter(p=>p.join.role==='main').map(p=>p.name).sort(),['Hall piece 1 of 2','Hall piece 2 of 2']);assert.ok(pieces(big).every(p=>p.w<=396));
 /* an L-shaped hall wider than the roll: the leg is the join, and only the leg */
 const rects=[{x:0,y:0,w:150,l:600},{x:150,y:450,w:350,l:150}],shape={version:1,allowanceCm:5,rects,outlines:require('../lib/cutting-shapes').outlines(rects),w:500,l:600,area:150*600+350*150};
 const hall=E.plan({...spec,pieces:[{id:'h',name:'Hall',width:5,length:6,source:'h',shape,fixed:true}]});assert.equal(hall.blocked,undefined);noOverlap(hall);
 const strip=hall.joins[0].strip;assert.equal(strip.length,150,'the strip is only as long as the part of the hall past the roll');assert.equal(strip.pieces,1);assert.equal(strip.width,114);
 const main=pieces(hall).find(p=>p.join.role==='main');assert.ok(main.shape&&main.shape.rects.length===2,'the main piece keeps the hall’s shape');assert.equal(main.w,396);
 /* stairs and turning blanks are never joined */
 assert.ok(E.plan({...spec,pieces:[{id:'s',name:'Stair 1',width:4.5,length:0.5,source:'s',fixed:true,noJoin:true}]}).blocked);
});
test('the room-by-room price, the warehouse cuts and the cutting sheet all carry the join',()=>{
 const job={rooms:{a:{name:'Lounge',len:5,wid:4.6,status:'verified',want:'c',spec:{floor:'carpet',dir:'len'}},b:{name:'Bedroom',len:3.4,wid:3,status:'verified',want:'c',spec:{floor:'carpet'}}},brief:{choices:[{k:'c',title:'Sirius',w:4,widths:[4],unit:'m'}]}};
 const groups=L.carpetGroups(job,L.roomsOf(job));assert.equal(groups.unfit.length,0);assert.equal(groups.groups[0].cut,7.7+3.1);
 const s=L.supplyPlan(job);assert.equal(s.problems.length,0);assert.equal(s.groups[0].cut,10.8);assert.equal(s.groups[0].sq,43.2);
 assert.equal(s.groups[0].cuts.map(c=>c.label).join(' | '),'Lounge — main piece | Lounge — join strip | Bedroom');
 const pr=L.pricingOf(job),c=pr.carpets.find(x=>x.name==='Lounge');assert.equal(c.plan.joined,true);assert.equal(c.std.fits,true,'the shop is shown what a wider roll would have needed');assert.equal(c.std.best.rollW,5);
 /* the sheet: a JOIN badge on the pieces and the pile instruction */
 const plan=E.plan({...spec,pieces:[{id:'a',name:'Lounge',width:4.7,length:5.1,source:'a'}]}),html=require('../lib/cutting-print').render({ref:'M-TEST',rooms:{a:{name:'Lounge'}},customer:{name:'ZZ'},cuttingApproval:{plan,at:'2026-12-12T10:00:00Z',byName:'Test',signature:plan.signature}});
 assert.match(html,/Joined rooms\./);assert.match(html,/never turn a join strip/);assert.match(html,/>JOIN</);assert.match(html,/Join pieces on this cut\./);assert.match(html,/Lounge join strip 1 of 2/);
});
test('a walk-in quote with a staircase joins a room wider and longer than the roll',()=>{
 const S=require('../lib/walkin-stairs'),stairs=S.room({count:13,width:{unit:'cm',value:'90',inches:''},run:{unit:'cm',value:'45',inches:''},coverage:'full',finish:'taping',runnerWidth:{unit:'cm',value:'69',inches:''},turns:[]},'Stairs');
 const job={rooms:{a:{name:'Lounge',len:5,wid:4.6,source:'customer',cutAllowance:0,want:'c',spec:{floor:'carpet',dir:'len'}},s:Object.assign({name:'Stairs',source:'customer',cutAllowance:0,want:'c',spec:{floor:'carpet'}},stairs)},brief:{choices:[{k:'c',title:'Sirius',w:4,widths:[4],unit:'m',type:'Carpet roll'}]}};
 const out=S.supply(job);assert.deepEqual(out.problems,[]);const all=out.plan.bins.flatMap(b=>b.pieces);
 assert.ok(all.some(p=>p.name==='Lounge main piece'&&p.w===400&&p.l===500));const strips=all.filter(p=>/Lounge join strip/.test(p.name));assert.ok(strips.length>=1&&strips.length<=2);assert.ok(strips.every(p=>p.w===70&&p.pile==='down'));
 assert.match(out.groups[0].cuts.map(c=>c.note).join(' '),/joined room: pile the same way in every piece/);
});
