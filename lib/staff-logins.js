'use strict';
/* Staff logins, run by the owner: everyone signs in with their own mobile and a texted code. The owner adds a person
   with their name, mobile and job, changes or switches off a login, and sends them a set-up text with the link and how
   to put Floor Pilot on their phone. The owner's own login is never changed here. */
const sms=require('./sms');
const JOBS={shop:'Sales (shop)',fitter:'Fitter',estimator:'Estimator',warehouse:'Warehouse'};
const fail=(status,message)=>{throw {status,code:'staff',message};};
function make({db,q,st,texter,now,newId,url}){
 /* the owner and the shop's shared password login are not managed here */
 const fixed=x=>!x||x.role==='owner'||/^password:/.test(String(x.mobile||''));
 const owner=u=>{if(u?.role!=='owner'||u.trial)fail(403,'Only the owner can manage staff logins.');};
 const all=()=>db.prepare('SELECT id,name,mobile,role,active,created FROM users ORDER BY active DESC,name').all();
 function list(u){owner(u);const texts=st.getDoc('settings/staffTexts').data||{};return {jobs:JOBS,people:all().filter(x=>!fixed(x)).map(x=>({...x,active:!!x.active,job:JOBS[x.role]||x.role,texted:texts[x.id]||null}))};}
 function save(u,b){owner(u);const name=String(b?.name||'').replace(/\s+/g,' ').trim(),mobile=sms.normaliseMobile(b?.mobile),role=String(b?.role||'');
  if(name.length<2||name.length>60)fail(400,'Put in their name, as it should show on jobs.');if(!mobile)fail(400,'Put in a UK mobile number.');if(!JOBS[role])fail(400,'Choose their job.');
  const byMobile=q.userByMobile.get(mobile),cur=b?.id?q.userById.get(String(b.id)):null;
  if(b?.id&&!cur)fail(404,'That login is not on the list. Reload the page.');
  if(byMobile&&byMobile.role==='owner'||cur&&fixed(cur))fail(409,'That is the owner’s own login. It is not changed here.');
  if(byMobile&&(!cur||byMobile.id!==cur.id))fail(409,'That mobile number already signs in as '+byMobile.name+'. Change that login instead.');
  if(cur){db.prepare('UPDATE users SET name=?,mobile=?,role=?,active=1 WHERE id=?').run(name,mobile,role,cur.id);if(cur.role!==role||cur.mobile!==mobile)q.dropSessionsOf.run(cur.id);st.audit(u.id,'staff login changed',name+' '+JOBS[role]);return {ok:true,id:cur.id};}
  const id=newId();q.addUser.run(id,name,mobile,role,new Date(now()).toISOString());st.audit(u.id,'staff login added',name+' '+JOBS[role]);return {ok:true,id};}
 function off(u,b){owner(u);const cur=q.userById.get(String(b?.id||''));if(fixed(cur))fail(404,'That login is not on the list.');
  db.prepare('UPDATE users SET active=? WHERE id=?').run(b?.on?1:0,cur.id);if(!b?.on)q.dropSessionsOf.run(cur.id);st.audit(u.id,b?.on?'staff login switched on':'staff login switched off',cur.name);return {ok:true};}
 const textFor=x=>'Hi '+String(x.name).split(' ')[0]+', you are set up on Floor Pilot, the Innovation Flooring Direct shop system. Open '+url+' and sign in with this mobile number. You will be texted a code.\n\nTo put it on your phone: iPhone, open the link in Safari, tap Share then Add to Home Screen. Android, open it in Chrome and tap Install app.';
 function preview(u,id){owner(u);const cur=q.userById.get(String(id||''));if(fixed(cur))fail(404,'That login is not on the list.');return {to:cur.mobile,text:textFor(cur)};}
 async function sendText(u,b){owner(u);const cur=q.userById.get(String(b?.id||''));if(fixed(cur))fail(404,'That login is not on the list.');if(!cur.active)fail(409,'Switch the login on before sending the set-up text.');
  if(!texter?.ready)fail(409,'Texting is not set up, so nothing was sent.');const r=await texter.send(cur.mobile,textFor(cur));
  const at=new Date(now()).toISOString(),d=require('./store').docPath('settings/staffTexts');st.setDoc(d,{...(st.getDoc(d.path).data||{}),[cur.id]:{at,ref:r&&r.ref||''}});st.audit(u.id,'staff set-up text sent',cur.name);return {ok:true,at};}
 return {list,save,off,preview,sendText,JOBS};
}
module.exports={make};
