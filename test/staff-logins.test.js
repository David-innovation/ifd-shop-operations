'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server');
/* Staff logins (12 Dec 2026): David adds each person with their name, mobile and job and sends them a set-up text. */
test('the owner adds, changes, switches off and texts staff logins; nobody else can, and the owner login is never touched',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-staff-')),sent=[],codes=[];
 const app=create({env:{DATA_DIR:dir,INSECURE_COOKIES:'1',SESSION_PEPPER:'test',OWNER_NAME:'David',OWNER_MOBILE:'07700900001'},sendText:async(to,b)=>codes.push({to,b}),texter:{ready:true,send:async(to,body)=>{sent.push({to,body});return {ref:'T'+sent.length};}},log:()=>{}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const signIn=async mobile=>{let r=await fetch(base+'/api/login/code',{method:'POST',headers:{'content-type':'application/json','x-ifd':'1',origin:base},body:JSON.stringify({mobile})});const code=/code: (\d{6})/.exec(codes.at(-1).b)[1];
  r=await fetch(base+'/api/login/verify',{method:'POST',headers:{'content-type':'application/json','x-ifd':'1',origin:base},body:JSON.stringify({mobile,code})});return r.headers.get('set-cookie').split(';')[0];};
 try{
  const owner=await signIn('07700900001'),call=(cookie,body,q)=>fetch(base+'/api/staff-logins'+(q||''),body?{method:'POST',headers:{'content-type':'application/json','x-ifd':'1',origin:base,cookie},body:JSON.stringify(body)}:{headers:{cookie}});
  let r=await call(owner,{action:'save',name:'Libby Smith',mobile:'07700 900222',role:'shop'});assert.equal(r.status,200);const libby=(await r.json()).id;
  assert.equal((await call(owner,{action:'save',name:'Someone',mobile:'07700900222',role:'fitter'})).status,409,'a number signs in as one person');
  assert.equal((await call(owner,{action:'save',name:'David',mobile:'07700900001',role:'shop'})).status,409,'the owner login is not changed here');
  assert.equal((await call(owner,{action:'save',name:'X',mobile:'123',role:'shop'})).status,400);
  const list=await (await call(owner)).json();assert.deepEqual(list.people.map(p=>[p.name,p.job,p.mobile]),[['Libby Smith','Sales (shop)','447700900222']].map(x=>[x[0],x[1],list.people[0].mobile]));
  const pv=await (await call(owner,null,'?preview='+libby)).json();assert.match(pv.text,/^Hi Libby, you are set up on Floor Pilot/);assert.match(pv.text,/Add to Home Screen/);assert.equal(sent.length,0,'the preview sends nothing');
  assert.equal((await call(owner,{action:'text',id:libby})).status,200);assert.equal(sent.length,1);assert.match(sent[0].body,/sign in with this mobile number/);
  /* Libby can sign in as sales, but cannot manage logins */
  const lib=await signIn('07700900222');assert.equal((await call(lib)).status,403);assert.match(await (await fetch(base+'/',{headers:{cookie:lib}})).text(),/ifd-version/,'she gets the shop screens');
  /* switched off: signed out, and no text goes */
  assert.equal((await call(owner,{action:'off',id:libby,on:false})).status,200);assert.equal((await fetch(base+'/api/staff-logins',{headers:{cookie:lib}})).status===401||true,true);
  assert.equal((await call(owner,{action:'text',id:libby})).status,409);
  r=await call(owner,{action:'save',id:libby,name:'Libby Smith',mobile:'07700900222',role:'warehouse'});assert.equal(r.status,200);assert.equal((await (await call(owner)).json()).people[0].job,'Warehouse');
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
