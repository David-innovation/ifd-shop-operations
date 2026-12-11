'use strict';
const {docPath} = require('./store');
const slots = ['8-10am','10am-12pm','11am-1pm','1-3pm','2-4pm','3-5pm'];
const fail = (status, message) => { throw {status,code:'appointment',message}; };
function make({st,cmds,users,now,L,broadcast,copies}) {
  const shop = u => ['owner','shop'].includes(u.role);
  const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));
  function allowed(j,u) {
    if(shop(u)) return true;
    const role=j.visitId?'estimator':'fitter';
    if(u.role !== role) return false;
    if(j.fitterId) return j.fitterId === u.id;
    // Owner trial identities are virtual, so they are absent from the users table.
    // Allow only explicitly named trial work for that owner's existing trial identity.
    if(role==='fitter' && u.id.startsWith('trial_') && /^ZZ[ -]?TEST/i.test(j.customer?.name||'')){
      const owner=users().find(x=>x.id===u.id.slice(6)&&x.active&&x.role==='owner');
      return !!owner && j.fitter===owner.name+' - fitter trial' && u.name===j.fitter;
    }
    // Existing jobs assign fitters by name. Ambiguous names never grant access.
    return j.fitter === u.name && users().filter(x=>x.active && x.role===role && x.name===u.name).length===1;
  }
  const inspections=require('./herringbone-inspections')({st,L,allowed,now,broadcast});
  const eligible = j => j.status==='open' && j.type==='Fitting' && j.diary===true && /^\d{4}-\d{2}-\d{2}$/.test(j.date||'') && j.date>=today();
  const work=require('./fitter-work').make({st,cmds,allowed,L,now,broadcast,slots});
  function visitJob(j,id){
    const v=j.pre?.[id];
    if(!v||!['measure','both'].includes(v.kind))return null;
    return {...j,visitId:id,date:v.date,fitter:v.who,fitterId:v.whoId,type:'Fitting',diary:v.status==='booked'};
  }
  /* a runner template visit or a Gripfill visit belongs to the fitter it is booked with, whoever has the fitting itself */
  const stagedJob=(j,v)=>({...j,visitId:'',fitter:v.who,fitterId:v.whoId||''});
  function stagedList(u){
    if(!shop(u)&&u.role!=='fitter')return [];
    return st.list('jobs','','asc',0).flatMap(r=>{
      const j=r.data;if(j.status!=='open')return [];
      const need=L.stagedNeeds(j),c=j.customer||{};
      return Object.entries(j.pre||{}).filter(([,v])=>L.isStaged(v)&&v.status==='booked'&&/^\d{4}-\d{2}-\d{2}$/.test(v.date||'')&&allowed(stagedJob(j,v),u)).map(([k,v])=>({id:r.id,visitId:k,kind:v.kind,label:L.PRE_KINDS[v.kind],date:v.date,slot:v.slot||'',who:v.who||'',ref:j.ref||r.id,name:c.name||'',address:[c.address,c.postcode].filter(Boolean).join(', '),phone:c.phone||'',fitDate:/^\d{4}-\d{2}-\d{2}$/.test(j.date||'')?j.date:'',
        glue:v.kind==='gripfill'||need.gripfillAtTemplate?need.areas:[],needGlue:v.kind==='gripfill'||(v.kind==='template'&&need.gripfillAtTemplate),
        stairs:v.kind==='template'?L.runnerRooms(j).map(x=>({name:x.name||'Stairs',note:String(x.note||'').split(/ (?:Customer measurements|Staff-entered sizes)/)[0],verified:x.status==='verified'})):[],
        canDone:shop(u)||v.date<=today()}));
    }).sort((a,b)=>a.date.localeCompare(b.date));
  }
  function stagedDone(b,u){
    const d=docPath('jobs/'+String(b.jobId||'')),r=d&&st.getDoc(d.path),j=r?.data,id=String(b.visitId||''),v=j?.pre?.[id];
    if(!r?.exists||!v||!L.isStaged(v)||!['owner','shop','fitter'].includes(u.role)||!allowed(stagedJob(j,v),u))fail(403,'This is not your visit.');
    if(j.status!=='open')fail(409,'This job is closed.');
    if(v.status==='done')return {ok:true,duplicate:true};
    if(v.status!=='booked')fail(409,'This visit is no longer booked.');
    if(b.date!==v.date)fail(409,'The visit date changed. Refresh before saving.');
    if(!shop(u)&&v.date>today())fail(409,'This visit is not until '+v.date+'. Mark it done on the day.');
    const need=L.stagedNeeds(j),note=String(b.note||'').trim();
    if(note.length>1000)fail(400,'Keep the notes under 1,000 characters.');
    if((v.kind==='gripfill'||need.gripfillAtTemplate)&&b.glued!==true)fail(400,'Tick that the gripper is glued down. It has to be set before the fitting.');
    const at=new Date(now()).toISOString(),sizes=v.kind==='template'&&b.sizesOk===true,key=require('node:crypto').randomUUID();
    const patch={pre:{[id]:{status:'done',doneAt:at,doneBy:u.name,doneById:u.id,notes:note,glued:b.glued===true}},log:{[key]:{at,by:u.id,text:u.name+': '+L.PRE_KINDS[v.kind]+' done'+(sizes?'. Stair sizes verified from the template':'')+(note?'. '+note:'')}}};
    if(sizes){patch.rooms={};for(const x of L.runnerRooms(j).filter(x=>x.status!=='verified'))patch.rooms[x.k]={status:'verified',verBy:u.name,verRole:'fitter',verOn:today(),verAt:at,verById:u.id,verVia:id,checkWhy:''};}
    st.updateDoc(d,patch);st.audit(u.id,'staged visit done',d.path+': '+id);broadcast('jobs');return {ok:true};
  }
  const prefix=j=>j.visitId?'visit-slot:'+encodeURIComponent(j.visitId)+':':'fit-slot:';
  function text(j,slot,delay=false) {
    const date = new Date(j.date+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short'});
    const person=j.visitId?'estimator':'fitter';
    const test = /^ZZ[ -]?TEST/i.test((j.customer||{}).name||'') ? 'STAFF TEST - ' : '';
    if(delay)return test+'Innovation Flooring: Sorry, your '+person+' is delayed. New arrival: '+date+', '+slot+'. Thank you for your patience. No SMS replies.';
    return test+'Innovation Flooring: Your '+person+' will arrive '+date+', '+slot+'. For changes call 01419525200. No SMS replies. Thank you!';
  }
  const messages = j => Object.values(j.msgs||{}).filter(m=>String(m.rev||'').startsWith(prefix(j)));
  function list(u){
    if(!shop(u)&&!['fitter','estimator'].includes(u.role)) fail(403,'Only fitters, estimators and shop staff can use this page.');
    const result={inspections:inspections.list(u),staged:stagedList(u),role:u.role,today:today(),availability:require("./my-availability").read(st,u),canSetAvailability:["fitter","estimator"].includes(u.role),name:u.name,shop:shop(u),owner:u.role==='owner',trial:!!u.trial,testOnly:cmds.status().testOnly,slots,jobs:st.list('jobs','', 'asc',0).flatMap(r=>[r,...Object.keys(r.data.pre||{}).map(id=>({id:r.id,data:visitJob(r.data,id)})).filter(r=>r.data)]).filter(r=>(eligible(r.data)||(shop(u)&&r.data.status==='open'&&r.data.visitId&&r.data.measureHandover&&r.data.pre[r.data.visitId]?.status==='done'&&r.data.date>=new Date(Date.parse(today()+'T12:00:00Z')-7*86400000).toISOString().slice(0,10))||(r.data.status==='open'&&r.data.visitId&&r.data.pre[r.data.visitId]?.status==='booked'&&r.data.date<=today())||(r.data.status==='open'&&r.data.type==='Fitting'&&r.data.diary&&r.data.date<=today()))&&allowed(r.data,u)).map(r=>{
      const j=r.data,c=j.customer||{}; return {slotDeadline:require('./slot-deadline').check(j,now()),id:r.id,visitId:j.visitId||'',visitCompleted:!!(j.visitId&&j.pre[j.visitId]?.status==='done'),kind:j.visitId?'Estimator visit':'Fitting',visitVersion:j.visitId?(j.pre[j.visitId].rescheduleVersion||0):0,visitDuration:j.visitId?(j.pre[j.visitId].duration||60):0,ref:j.ref,name:c.name,date:j.date,reservation:j.visitId?null:j.fittingReservation,fitter:j.fitter,address:[c.address,c.postcode].filter(Boolean).join(', '),phone:c.phone,arrivalSlot:messages(j).filter(m=>['sent','delivered'].includes(m.state)&&m.snap?.date===j.date).at(-1)?.snap?.slot||'',canSign:!j.visitId&&j.date<=today()&&!Object.values(j.customerSignoffs||{}).some(x=>x.date===j.date&&x.outcome==='clear'&&x.signed&&(!j.activeSnag||x.snagKey===j.activeSnag.key)),signStatement:require('./customer-signoff').statement,issueStatement:require('./customer-signoff').issueStatement,paymentNotice:require('./customer-signoff').paymentNotice,completionProblems:[...L.canComplete(j).why,...require('./fitter-work').completionProblems(j)],
        estimator:j.visitId?require('./estimator-details').editable(st.getDoc('jobs/'+r.id).data,L):null,details:require('./fitter-details').details(st.getDoc('jobs/'+r.id).data,L),work:j.visitId?null:{...require('./fitter-work').view(j),items:L.linesOf(j).filter(x=>x.hold!=='none').map(x=>({title:x.title,qty:x.qty,unit:x.unit})),rooms:L.roomsOf(j).map(x=>({name:x.name,len:x.len,wid:x.wid,area:x.area}))},workProfiles:require('./fitter-work').profiles,workReasons:require('./fitter-work').reasons,
        previews:slots.map(s=>text(j,s)),delayPreviews:slots.map(s=>text(j,s,true)),canDelay:messages(j).some(m=>['sent','delivered'].includes(m.state)&&m.snap?.date===j.date),messages:messages(j).map(m=>({state:m.state,body:m.body,at:m.at,byName:m.byName,error:m.err||''}))};
    }).sort((a,b)=>a.date.localeCompare(b.date))};
    return u.role==='fitter'?require('./fitter-privacy').project(result):result;
  }
  async function signoff(b,u){
    const d=docPath('jobs/'+String(b.jobId||'')),r=d&&st.getDoc(d.path);
    if(!r?.exists||!allowed(r.data,u)||b.visitId)fail(403,'This is not your assigned fitting.');
    const out=cmds.customerSignoff(b,u),k=String(b.key||''),rec=()=>st.getDoc(d.path).data.customerSignoffs?.[k];
    if(!out.ok||out.duplicate||!rec()?.signed)return out;
    const j=st.getDoc(d.path).data,c=j.customer||{},first=String(c.name||'').trim().split(/\s+/)[0]||'there';
    /* the customer's own copy of what was signed in their name: a private link only they are sent */
    let copyUrl='';try{copyUrl=copies?copies.issue(b.jobId,k):'';}catch(e){copyUrl='';}
    /* unfinished work: the customer gets it in writing straight away, whatever is said on the doorstep */
    if(b.outcome==='issues'){
      const items=(out.failed||[]).length?out.failed:[String(b.note||'').trim().slice(0,160)].filter(Boolean);
      const sms='Innovation Flooring: your fitting is not finished.'+(items.length?' Outstanding: '+items.join('; ').slice(0,150)+'.':'')+' Your fitter must book a return visit with you before leaving. Do not pay the fitter until the job is 100% complete. Queries 01419525200. No SMS replies.';
      const email='Hello '+first+',\n\nYour fitter has been today, but the work is not finished.\n\n'+(items.length?'Not finished:\n'+items.map(x=>'- '+x).join('\n')+'\n\n':'')+'Your fitter must agree a return visit with you before leaving, and book it in their diary.\n\n'+require('./customer-signoff').noPay+(copyUrl?'\n\nYour copy of what was signed: '+copyUrl+'\nIf you did not check and sign this yourself, call the shop on 0141 952 5200.':'')+'\n\nIf you have any concerns, call the shop on 0141 952 5200.\n\nInnovation Flooring Direct';
      out.notice={};
      if(c.phone){try{const m=await cmds.run('msg.send',{jobId:b.jobId,key:b.key+'-np',kind:'other',channel:'sms',to:c.phone,body:sms,rev:'not-finished:'+b.key,byName:u.name},u);out.notice.text=m?.state||'sent';}catch(e){out.notice.text='failed';}}
      if(c.email){try{const m=await cmds.run('msg.send',{jobId:b.jobId,key:b.key+'-npe',kind:'other',channel:'email',to:c.email,subject:'Your fitting is not finished yet · '+(j.ref||b.jobId),body:email,rev:'not-finished-email:'+b.key,byName:u.name},u);out.notice.email=m?.state||'sent';}catch(e){out.notice.email='failed';}}
      const went=x=>x==='sent'||x==='delivered';out.notice.sent=went(out.notice.text)||went(out.notice.email);
      /* nothing reached the customer in writing: the shop has to know, so it can ring them */
      if(!out.notice.sent){const w=st.getDoc(d.path).data.fitterWork||{};st.updateDoc(d,{fitterWork:{shopAttention:String(w.shopAttention||'')+' The written notice could not be sent to the customer, so ring them to confirm they are not to pay.',version:(w.version||0)+1}});broadcast('jobs');}
      return out;
    }
    /* finished: their copy goes to their own phone the moment it is signed. The thank-you email carries it too. */
    let text='none',note='No mobile number on the job, so the customer’s copy could not be texted.';
    if(c.phone&&copyUrl){
      const name=String(rec().name||'').replace(/\s+/g,' ').trim().slice(0,60);
      const sms='Innovation Flooring: your fitting '+(j.ref||'')+' was signed off as finished at '+require('./signoff-copy').when(rec().at)+' in the name of '+name+'. Your copy: '+copyUrl+' If you did not check and sign this yourself, call 01419525200. No SMS replies.';
      try{const m=await cmds.run('msg.send',{jobId:b.jobId,key:b.key+'-copy',kind:'other',channel:'sms',to:c.phone,body:sms,rev:'signoff-copy:'+b.key,byName:'The system'},u);text=m?.state||'sent';note=['sent','delivered'].includes(text)?'':'The customer’s copy has not been confirmed as texted. Check Messages.';}
      catch(e){text=e.code==='test_mode'?'test':'failed';note=text==='test'?'':'The customer’s copy could not be texted.';}
    }
    const audit=rec().audit||{flags:[]};
    st.updateDoc(d,{customerSignoffs:{[k]:{copy:{text},audit:{flags:note?[...(audit.flags||[]),note]:(audit.flags||[])}}}});broadcast('jobs');
    return out;
  }
  async function send(b,u){
    const d=docPath('jobs/'+String(b.jobId||'')),r=d&&st.getDoc(d.path);
    if(!r||!r.exists)fail(403,'This is not an assigned job.');
    const j=b.visitId?visitJob(r.data,String(b.visitId)):r.data;
    if(!j||!allowed(j,u))fail(403,'This is not an assigned visit or job.');
    if(u.role==='shop')fail(403,'Time slots are given by the fitter or the estimator, not the shop.');
    if(!eligible(j)) fail(409,'This appointment is not booked for today or a future date.');
    if(b.date!==j.date) fail(409,'The appointment date changed. Refresh before sending.');
    const custom=shop(u)&&/^(?:[01]\d|2[0-3]):[0-5]\d to (?:[01]\d|2[0-3]):[0-5]\d$/.test(b.slot||'')&&b.slot.slice(0,5)<b.slot.slice(9);
    if(!slots.includes(b.slot)&&!custom) fail(400,'Choose an arrival slot or a valid shop-agreed start and end time.');
    if(['body','to','byName','again'].some(k=>Object.hasOwn(b,k))) fail(400,'Message wording and recipient are set by the job, not the sender.');
    const pending=messages(j).find(m=>['queued','unsure'].includes(m.state));
    if(pending) fail(409,'A previous slot message is still sending or uncertain. Ask the shop to check it before sending another.');
    const mode=b.mode||'arrival';
    if(!['arrival','delay'].includes(mode))fail(400,'Choose an arrival or delay notice.');
    const accepted=messages(j).filter(m=>['sent','delivered'].includes(m.state)&&m.snap?.date===j.date).sort((a,b)=>String(a.at).localeCompare(String(b.at)));
    if(mode==='delay'&&!accepted.length)fail(409,'Send the original arrival time before a delay notice.');
    if(mode==='delay'&&accepted.at(-1).snap?.slot===b.slot)fail(409,'Choose a different arrival slot for the delay.');
    const body=text(j,b.slot,mode==='delay'),rev=prefix(j)+j.date+':'+b.slot+(mode==='delay'?':delay':'');
    return cmds.run('msg.send',{jobId:b.jobId,kind:'other',channel:'sms',to:(j.customer||{}).phone,body,rev,byName:u.name,key:b.key,snap:{date:j.date,slot:b.slot,fitter:j.fitter,visitId:j.visitId||''}},u);
  }
  function createTest(u,b={}){
    if(u.role!=='owner'||!cmds.status().testOnly) fail(403,'Only the owner can create this test while test mode is on.');
    const estimator=b.kind==='estimator';
    const id=(estimator?'ZZ-ESTIMATOR-SLOTS-':'ZZ-SLOT-BUTTONS-')+today(),d=docPath('jobs/'+id);
    if(!st.getDoc(d.path).exists)st.setDoc(d,{status:'open',type:'Fitting',diary:true,date:new Date(Date.parse(today()+'T12:00:00Z')+86400000).toISOString().slice(0,10),fitter:'STAFF TEST',ref:id,customer:{name:'ZZ TEST arrival buttons',phone:u.mobile,address:'TEST ONLY - no appointment'},total:0,fitterDue:0,lines:{},notes:'Owner-authorised message test. No stock, payment or real fitting.'});
    if(estimator&&!st.getDoc(d.path).data.pre)st.updateDoc(d,{type:'Quote',diary:false,pre:{test:{kind:'measure',status:'booked',who:'STAFF TEST',date:new Date(Date.parse(today()+'T12:00:00Z')+86400000).toISOString().slice(0,10)}}});
    return {ok:true,id};
  }
  work.stagedDone=stagedDone;
  work.planCarpet=(b,u)=>{
 const d=docPath('jobs/'+String(b.jobId||'')),r=d&&st.getDoc(d.path),j=r?.data,v=j&&visitJob(j,String(b.visitId||''));if(!r?.exists||!v||!allowed(v,u)||!['owner','shop','estimator'].includes(u.role))fail(403,'Only the assigned estimator or shop can prepare this plan.');if(j.status!=='open')fail(409,'This job is closed.');if(b.version!==require('./estimator-details').token(j))fail(409,'The measurements changed. Reload before planning.');if(b.confirmed!==true)fail(400,'Confirm plain carpet, matching dye batch and pile direction.');if(!Array.isArray(b.widths)||!b.widths.length||b.widths.some(w=>![4,5].includes(w)))fail(400,'Choose available roll widths.');
 const first=L.roomsOf(j)[0],choice=first&&(L.choiceOf(j,first)||L.linesOf(j).find(l=>l.k===first.line));const spec={material:choice?.title||'Selected carpet',pattern:'plain',sameBatch:true,pileConfirmed:true,widths:b.widths};const proposal=require('./cutting-engine').forJob({...j,cuttingSpec:spec});if(proposal.blocked)fail(409,proposal.blocked);st.updateDoc(d,{cuttingSpec:spec,log:{['cutplan_'+now()]:{at:new Date(now()).toISOString(),by:u.id,text:'Draft cutting proposal prepared. No quote, stock or accepted cut changes.'}}});broadcast('jobs');return {ok:true};
 };
  work.estimatorDetails=require('./estimator-details').make({st,allowed,visitJob,L,now,broadcast});
  Object.assign(work,require('./estimator-reschedule')({st,allowed,visitJob,cmds,L,now,broadcast}));
  function photo(jobId,id,u){const r=st.getDoc('jobs/'+jobId);if(!r.exists||!(allowed(r.data,u)||Object.keys(r.data.pre||{}).some(k=>{const v=visitJob(r.data,k);return v&&allowed(v,u);}))||!require('./fitter-details').hasPhoto(r.data,id))fail(403,'This photo is not on your assigned job.');return true;}
  return {inspections,list,send,createTest,signoff,work,photo,allowed,visitJob};
}
module.exports={make,slots};

