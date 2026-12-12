'use strict';
/* Clearing the trial: the owner picks which jobs are real and the rest are removed for good.
   Owner only. A backup of every record is emailed first; if it cannot be sent, nothing is removed. Each removed job is
   written in the audit log with its reference and customer, and the tasks that belonged only to it go with it.
   Deliveries are not touched: a delivery that names a removed job is listed so the office can check it. */
const fail=(status,message)=>{throw {status,code:'trial_clear',message};};
function make({st,backup,broadcast}){
 const owner=u=>{if(u?.role!=='owner')fail(403,'Only the owner can clear trial jobs.');};
 const row=j=>{const d=j.data||{};return {id:j.id,ref:d.ref||'',customer:d.customer?.name||'',phone:d.customer?.phone||'',status:d.status||'',at:d.createdAt||d.at||'',sales:d.salesperson?.name||d.salesperson||'',total:Number(d.total)||0,test:d.test===true};};
 function list(u){owner(u);const jobs=st.list('jobs').map(row).sort((a,b)=>String(b.at).localeCompare(String(a.at)));return {jobs};}
 async function clear(u,b){owner(u);
  if(String(b?.confirm||'').trim().toUpperCase()!=='CLEAR')fail(400,'Type CLEAR to confirm.');
  const keep=new Set((b?.keep||[]).map(String)),all=st.list('jobs'),go=all.filter(j=>!keep.has(j.id));
  if(!keep.size)fail(400,'Tick at least one job to keep. To remove every job, ask for that separately.');
  if([...keep].some(id=>!all.some(j=>j.id===id)))fail(409,'The list has changed. Reload the page and check it again.');
  if(Number(b?.expect)!==go.length)fail(409,'The list has changed. Reload the page and check it again.');
  try{await backup.run(u.id);}catch(e){fail(409,'The backup could not be emailed, so nothing was removed: '+(e.message||e));}
  const gone=new Set(go.map(j=>j.id));let tasks=0;
  for(const j of go){const d=j.data||{};st.deleteDoc(require('./store').docPath('jobs/'+j.id).path);st.audit(u.id,'trial job removed',j.id+' '+(d.ref||'')+' '+(d.customer?.name||''));}
  for(const t of st.list('tasks'))if(gone.has(String(t.data?.jobId||''))){st.deleteDoc(require('./store').docPath('tasks/'+t.id).path);tasks++;}
  const deliveries=st.list('deliveries').filter(x=>Object.values(x.data?.lines||{}).some(l=>l&&gone.has(String(l.jobId||'')))).map(x=>({id:x.id,ref:x.data?.ref||x.data?.reference||'',supplier:x.data?.supplier||''}));
  st.audit(u.id,'trial cleared',JSON.stringify({removed:go.length,kept:keep.size,tasks}));broadcast('jobs');broadcast('tasks');
  return {removed:go.length,kept:keep.size,tasks,deliveries};}
 return {list,clear};
}
module.exports={make};
