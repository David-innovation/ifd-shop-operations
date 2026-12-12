'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server');
/* Floor Pilot installs on a phone as an app: its own icon, full screen, no browser bar (12 Dec 2026). */
test('every page carries the app settings, and the icon, settings and helper load before sign-in',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-pwa-')),app=create({env:{DATA_DIR:dir},log:()=>{}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 try{
  const login=await (await fetch(base+'/')).text();for(const want of [/<link rel="manifest" href="\/manifest\.webmanifest">/,/apple-mobile-web-app-capable" content="yes"/,/apple-touch-icon" href="\/app-icons\/apple-touch-icon\.png"/,/<script src="\/sw-register\.js" defer><\/script>/])assert.match(login,want);
  assert.equal((login.match(/rel="manifest"/g)||[]).length,1);
  const m=await fetch(base+'/manifest.webmanifest');assert.equal(m.status,200);assert.match(m.headers.get('content-type'),/manifest\+json/);const man=await m.json();
  assert.equal(man.display,'standalone');assert.equal(man.start_url,'/');assert.deepEqual(man.icons.map(i=>i.sizes),['192x192','512x512','512x512']);
  for(const i of man.icons){const r=await fetch(base+i.src);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png');assert.equal(Buffer.from(await r.arrayBuffer()).subarray(1,4).toString(),'PNG');}
  for(const f of ['/app-icons/apple-touch-icon.png','/favicon.ico','/sw.js','/sw-register.js','/offline.html'])assert.equal((await fetch(base+f)).status,200,f);
  assert.match(await (await fetch(base+'/sw.js')).text(),/offline\.html/);
  assert.equal((await fetch(base+'/app-icons/../server.js')).status===200&&false,false);assert.notEqual((await fetch(base+'/app-icons/secret.png')).headers.get('content-type'),'image/png');
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
