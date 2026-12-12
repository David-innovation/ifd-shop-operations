'use strict';
/* Sold stock waiting to go: when an order is sold for collection or delivery, the warehouse shelves it and records where,
   so the shop knows where to find it when the customer comes or the van is loaded. Every shelving is kept on the job. */
const {docPath}=require('./store');
const fail=(status,message)=>{throw {status,code:'shelving',message};};
const tidy=(s,max)=>String(s??'').replace(/[\u0000-\u001f<>]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
function make({st,now,broadcast}){
 const access=u=>{if(!['owner','shop','warehouse'].includes(u?.role))fail(403,'Shop or warehouse access required.');};
 const waiting=j=>j&&j.status==='open'&&['Collection','Delivery'].includes(j.type)&&Object.values(j.lines||{}).some(l=>l&&!l.gone&&!l.released);
 function list(u){access(u);return {jobs:st.list('jobs').filter(r=>waiting(r.data)).map(r=>({id:r.id,ref:r.data.ref||'',customer:r.data.customer?.name||'',type:r.data.type,date:r.data.date||'',shelved:r.data.shelved||null,
  items:Object.values(r.data.lines||{}).filter(l=>l&&!l.gone&&!l.released).map(l=>l.title+(l.qty?' ('+l.qty+' '+(l.unit||'')+')':''))})).sort((a,b)=>String(a.date||'9').localeCompare(String(b.date||'9')))};}
 function shelve(u,b){access(u);const d=docPath('jobs/'+String(b?.jobId||'')),r=d&&st.getDoc(d.path);if(!r?.exists)fail(404,'That order is not on the list.');const j=r.data;
  if(!waiting(j))fail(409,'That order is not waiting for collection or delivery.');
  const place=tidy(b?.place,40),shelf=tidy(b?.shelf,40);if(!place)fail(400,'Choose where it is: warehouse 4, warehouse 8 or the shop floor.');if(!shelf)fail(400,'Say which shelf or bay it is on.');
  const at=new Date(now()).toISOString(),rec={place,shelf,at,by:u.id,byName:u.name},was=j.shelved,where=place+', '+shelf;
  const log={['g'+at.replace(/\D/g,'')+Math.random().toString(36).slice(2,6)]:{at,by:u.id,text:(was?'Moved from '+was.place+', '+was.shelf+' to ':'Shelved for '+(j.type==='Delivery'?'delivery':'collection')+' in ')+where+' by '+u.name+'.'}};
  st.updateDoc(d,{shelved:rec,shelvedHistory:[...(j.shelvedHistory||[]),rec].slice(-20),log});broadcast('jobs');st.audit(u.id,'order shelved',(j.ref||b.jobId)+' '+where);return {ok:true,shelved:rec};}
 return {list,shelve};
}
module.exports={make};
