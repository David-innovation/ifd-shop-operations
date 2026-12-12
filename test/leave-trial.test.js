'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server');
/* the owner can always get out of the fitter trial with a plain link (12 Dec 2026: the button did not show for David) */
test('the leave link ends the trial sign-in, and signing in again gives the owner the shop view',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-trial-')),codes=[],app=create({env:{DATA_DIR:dir,INSECURE_COOKIES:'1',SESSION_PEPPER:'test',OWNER_NAME:'David',OWNER_MOBILE:'07700900001'},sendText:async(to,b)=>codes.push(b),log:()=>{}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port,h={'content-type':'application/json','x-ifd':'1',origin:base};
 const signIn=async()=>{await fetch(base+'/api/login/code',{method:'POST',headers:h,body:JSON.stringify({mobile:'07700900001'})});const v=await fetch(base+'/api/login/verify',{method:'POST',headers:h,body:JSON.stringify({mobile:'07700900001',code:/code: (\d{6})/.exec(codes.at(-1))[1]})});return v.headers.get('set-cookie').split(';')[0];};
 try{
  const owner=await signIn(),t=await fetch(base+'/api/fitter-trial',{method:'POST',headers:{...h,cookie:owner},body:JSON.stringify({enabled:true})});assert.equal(t.status,200);
  const trial=t.headers.get('set-cookie').match(/ifd_s=[^;]+/)[0];assert.match((await (await fetch(base+'/api/me',{headers:{cookie:trial}})).json()).id,/^trial_/);
  assert.match(await (await fetch(base+'/',{headers:{cookie:trial}})).text(),/leaveTrial/,'the trial screen carries the way out');
  const r=await fetch(base+'/leave-fitter-trial',{headers:{cookie:trial},redirect:'manual'});assert.equal(r.status,302);assert.match(r.headers.get('set-cookie'),/ifd_s=; .*Max-Age=0/);
  assert.equal((await fetch(base+'/api/me',{headers:{cookie:trial}})).status,401,'the trial sign-in has ended');
  const again=await signIn();assert.equal((await (await fetch(base+'/api/me',{headers:{cookie:again}})).json()).role,'owner');assert.match(await (await fetch(base+'/',{headers:{cookie:again}})).text(),/ifd-version/,'back on the shop screens');
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
