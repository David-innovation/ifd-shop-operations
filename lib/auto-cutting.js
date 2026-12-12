'use strict';
/* The cutting plan builds itself. Whenever a carpet job's measure changes, and nothing has been sold, paid or picked
   yet, Floor Pilot plans the whole job on the roll widths the carpet comes in: plain carpet may be turned to run across a
   room when that saves carpet, stairs drop into the offcuts, flooring rooms are left to their packs. The plan is saved
   as the job's approved plan, so the quote prices the carpet from it and the warehouse can print it straight away.
   Patterned carpet, or a plan the shop has set up by hand, is left to the shop. */
const crypto=require('node:crypto'),engine=require('./cutting-engine'),widths=require('./carpet-widths');
const PATTERN=/\b(pattern(ed)?|stripe[sd]?|check(ed)?|tartan|plaid|geometric|damask|floral|trellis|chevron|herringbone|argyle|paisley)\b/i;
const patterned=c=>c?.patterned===true||PATTERN.test(String(c?.title||''));
const SYSTEM={id:'system',name:'Floor Pilot',role:'owner'};

function supplyOf(plan,job,choice){
 const groups=[];
 for(const b of plan.bins){let g=groups.find(g=>g.w===b.w/100);if(!g){g={choice:choice.k,w:b.w/100,cut:0,sq:0,names:[],cuts:[]};groups.push(g);}
  g.cut=Math.round((g.cut+b.l/100)*100)/100;g.sq=Math.round(g.cut*g.w*100)/100;
  const rooms=[...new Set(b.pieces.flatMap(x=>x.sources||[x.source]))],names=[...new Set(rooms.map(k=>job.rooms?.[k]?.name).filter(Boolean))];
  g.names=[...new Set([...g.names,...names])];
  g.cuts.push({room:b.pieces[0].source,rooms,label:b.id,width:b.w/100,length:b.l/100,note:b.pieces.map(x=>x.name+(x.turned?' (turned)':'')).join(', ')});}
 return {groups,problems:[]};
}

function make({L,now}){
 const allocated=job=>L.linesOf(job).some(l=>l.variantId||l.hold&&l.hold!=='none'||l.picked||l.checked);
 const carpetRooms=job=>L.roomsOf(job).filter(r=>L.specOf(r)?.floor==='carpet');
 /* only plan jobs where nothing can be upset: open, unsold, unpaid, nothing picked, and not already priced the old way */
 function eligible(job){
  if(!job||job.status!=='open'||job.accepted||Object.keys(job.drafts||{}).length||Object.keys(job.pay||{}).length||allocated(job))return false;
  if(!carpetRooms(job).length)return false;
  if(job.cuttingSpec&&!job.cuttingSpec.auto)return false;
  if(!job.cuttingSpec&&L.quoteOf(job))return false;
  return true;
 }
 /* bump when the planning rules change, so every automatic plan is redone once under the new rules */
 const RULES='roll-tolerance-1pc';
 const roomsKey=job=>crypto.createHash('sha256').update(RULES+L.cuttingInputKey({...job,cuttingSpec:null})).digest('hex').slice(0,24);
 /* the plan for the job as it stands, or why there isn't one */
 function build(job){
  const rooms=carpetRooms(job),choice=L.choiceOf(job,rooms[0]);
  if(!choice)return {note:'Choose the carpet to plan the cuts.'};
  if(patterned(choice))return {note:'Patterned carpet: the shop plans these cuts by hand so the pattern lines up.'};
  const ws=widths.forChoice(choice);if(!ws.length)return {note:'Add the roll widths this carpet comes in to plan the cuts.'};
  let baseline=0;try{baseline=L.supplyPlan({...job,cuttingSpec:null,cuttingApproval:null}).groups.reduce((n,g)=>n+g.sq,0);}catch(e){}
  const spec={material:choice.title,pattern:'plain',widths:ws,sameBatch:true,pileConfirmed:true,auto:true,baselineArea:Math.round(baseline*100)/100};
  let plan;try{plan=engine.forJob({...job,cuttingSpec:spec});}catch(e){return {note:'The cutting plan could not be worked out: '+e.message};}
  if(!plan)return {note:'The cutting plan could not be worked out.'};
  if(plan.blocked)return {note:plan.blocked};
  const at=new Date(now()).toISOString(),staged={...job,cuttingSpec:spec};
  const approval={inputKey:L.cuttingInputKey(staged),signature:plan.signature,at,by:SYSTEM.id,byName:'Floor Pilot (automatic)',auto:true,rate:0,area:plan.area,baselineArea:spec.baselineArea,supply:supplyOf(plan,job,choice),plan};
  return {spec,approval};
 }
 /* what to write to the job, or null when it is already up to date */
 function refresh(job){
  if(!eligible(job))return null;
  const key=roomsKey(job);
  /* a job held back because a room was wider than the roll is planned again: those rooms are joined now */
  const wide=/too wide/i.test(job.cuttingAuto?.note||'');
  if(job.cuttingAuto?.key===key&&((job.cuttingAuto.note&&!wide)||L.cuttingApproved(job)))return null;
  const r=build(job),at=new Date(now()).toISOString();
  if(r.note){if(job.cuttingAuto?.key===key&&job.cuttingAuto.note===r.note)return null;return {clear:!!job.cuttingSpec,patch:{cuttingAuto:{key,at,note:r.note}},text:job.cuttingSpec?'Automatic cutting plan withdrawn: '+r.note:null};}
  const turned=r.approval.plan.turned||[],joined=(r.approval.plan.joins||[]).map(j=>j.name+(j.strip?' (join strip in '+(j.strip.pieces===1?'one piece':j.strip.pieces+' pieces')+')':'')),saved=Math.round((r.approval.baselineArea-r.approval.area)*100)/100;
  return {clear:true,patch:{cuttingSpec:r.spec,cuttingApproval:r.approval,cuttingAuto:{key,at,area:r.approval.area,baselineArea:r.approval.baselineArea,turned,...(joined.length?{joined}:{})}},
   text:'Cutting plan made automatically: '+r.approval.area.toFixed(2)+'m² of carpet'+(saved>0.004?', '+saved.toFixed(2)+'m² less than cutting room by room':'')+(turned.length?'. Turned to run across: '+turned.join(', '):'')+(joined.length?'. Wider than the roll, so joined with the pile the same way: '+joined.join(', '):'')+'.'};
 }
 return {eligible,build,refresh,patterned,SYSTEM};
}
module.exports={make,supplyOf,patterned};
