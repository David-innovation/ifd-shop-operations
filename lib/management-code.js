'use strict';
/* The management code: six numbers only the owner knows, set by the owner and asked for before anything is deleted
   for good. Kept as a salted hash in its own table, never in a record the screens can read. Five wrong tries lock it
   for fifteen minutes. */
const crypto=require('crypto');
const fail=(status,message)=>{throw {status,code:'management_code',message};};
function make({st,now=Date.now}){
 st.db.exec('CREATE TABLE IF NOT EXISTS management_code(id INTEGER PRIMARY KEY CHECK(id=1),salt TEXT NOT NULL,hash TEXT NOT NULL,at TEXT NOT NULL,wrong INTEGER NOT NULL DEFAULT 0,locked INTEGER NOT NULL DEFAULT 0)');
 const row=()=>st.db.prepare('SELECT * FROM management_code WHERE id=1').get();
 const hash=(code,salt)=>crypto.scryptSync(String(code),salt,32).toString('hex');
 function status(u){if(!u)fail(403,'Sign in first.');const r=row();return {set:!!r,at:r?r.at:''};}
 function set(u,b){if(u?.role!=='owner')fail(403,'Only the owner can set the management code.');const code=String(b?.code||'');
  if(!/^\d{6}$/.test(code))fail(400,'The management code is six numbers.');if(/^(\d)\1{5}$/.test(code)||'0123456789'.includes(code)||'9876543210'.includes(code))fail(400,'Pick six numbers that are harder to guess than that.');
  const salt=crypto.randomBytes(16).toString('hex'),at=new Date(now()).toISOString();
  st.db.prepare('INSERT INTO management_code(id,salt,hash,at,wrong,locked) VALUES(1,?,?,?,0,0) ON CONFLICT(id) DO UPDATE SET salt=excluded.salt,hash=excluded.hash,at=excluded.at,wrong=0,locked=0').run(salt,hash(code,salt),at);
  st.audit(u.id,'management code set','');return {set:true,at};}
 /* throws unless the code is right; every try is written down */
 function check(u,code,what){const r=row();if(!r)fail(409,'No management code has been set yet. The owner sets it under Management code.');
  if(r.locked>now())fail(423,'Too many wrong tries. The management code is locked until '+new Date(r.locked).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})+'.');
  const ok=/^\d{6}$/.test(String(code||''))&&crypto.timingSafeEqual(Buffer.from(hash(String(code),r.salt),'hex'),Buffer.from(r.hash,'hex'));
  if(!ok){const wrong=r.wrong+1,locked=wrong>=5?now()+15*60000:0;st.db.prepare('UPDATE management_code SET wrong=?,locked=? WHERE id=1').run(locked?0:wrong,locked);st.audit(u?.id||'','management code wrong',String(what||''));
   fail(403,locked?'Wrong code. Too many wrong tries, so it is locked for 15 minutes.':'That management code is not right. Nothing was deleted.');}
  st.db.prepare('UPDATE management_code SET wrong=0,locked=0 WHERE id=1').run();st.audit(u?.id||'','management code used',String(what||''));return true;}
 return {status,set,check};
}
module.exports={make};
