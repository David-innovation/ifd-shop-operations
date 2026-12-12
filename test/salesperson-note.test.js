'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{create}=require('../server'),{docPath}=require('../lib/store'),N=require('../lib/salesperson-note'),B=require('../lib/email-brand');
const L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* Every email and text a customer gets names the one person looking after them. */
test('the wording, where it goes in an email, and who is never named',()=>{
 assert.equal(N.line('David'),'David is looking after you personally at Innovation Flooring Direct. If you need anything at all, call 0141 952 5200 and ask for David.');
 const doc=B.open({title:'t',preheader:'p'})+B.row(B.p('Hello'))+B.footer(),out=N.html(doc,'David');
 assert.ok(out.indexOf('id="lookingAfterYou"')>0&&out.indexOf('id="lookingAfterYou"')<out.indexOf(N.MARK),'the box sits just above the footer');assert.match(out,/LOOKING AFTER YOU/);assert.match(out,/David is looking after you personally at Innovation Flooring Direct\./);assert.match(out,/href="tel:01419525200"[^>]*>0141 952 5200<\/a> and ask for David\./);
 assert.equal(N.html(out,'David'),out,'never twice');assert.equal(N.html(doc,''),doc);assert.equal(N.html(undefined,'David'),undefined);
 assert.doesNotMatch(N.html(doc,'<b>Dav</b>id'),/<b>Dav|<\/b>id/,'a typed name cannot carry markup');
 const coll=require('../lib/collection').html('Your order is ready to collect.');assert.ok(N.html(coll,'Libby').indexOf('lookingAfterYou')<N.html(coll,'Libby').indexOf('A local shop. Here to help.'));
 const job={quotes:{q1:{at:'2026-12-03T10:00:00Z',byName:'Libby',lines:[{label:'Flooring',price:90}]}}};
 assert.equal(N.nameFor(L,job,'sale-booked:abc'),'Libby');assert.equal(N.nameFor(L,job,'shop-accepted:q1'),'','an email to the shop is not the customer’s');assert.equal(N.nameFor(L,job,'late-delivery:x'),'');assert.equal(N.nameFor(L,{},'q1'),'');assert.equal(N.nameFor(L,null,'q1'),'');
});
test('a text is signed with their name only where it ends with the shop’s name and still fits one text',()=>{
 assert.equal(N.signText('Your measure is booked for Tue 15 Dec. Innovation Flooring Direct','Libby'),'Your measure is booked for Tue 15 Dec. Libby, Innovation Flooring Direct');
 assert.equal(N.signText('Your fitter is on the way.','Libby'),'Your fitter is on the way.');
 const long='x'.repeat(130)+' Innovation Flooring Direct';assert.equal(long.length,157);assert.equal(N.signText(long,'Libby'),long,'it would tip over 160, so it is left alone');
 const signed=N.signText('Hello. Innovation Flooring Direct','Libby');assert.equal(N.signText(signed,'Libby'),signed);assert.equal(N.signText('Hello. Innovation Flooring Direct',''),'Hello. Innovation Flooring Direct');
});
const NOW='2026-12-12T09:00:00Z';
test('a customer email and text from a job carry the salesperson; the shop’s own alert and a job with nobody named do not',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifd-sales-note-')),sent=[],texts=[];
 const app=create({env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>Date.parse(NOW),mailer:{ready:true,send:async m=>{sent.push(m);return {ref:'e'+sent.length};}},texter:{ready:true,send:async(to,body)=>{texts.push({to,body});return {ref:'s'+texts.length};}},log:()=>{},pollMs:3600000});
 try{app.store.setDoc(docPath('settings/main'),{msgs:{testOnly:false,allow:[]}});
  const job=over=>Object.assign({status:'open',type:'Collection',ref:'M-NOTE1',total:300,customer:{name:'Mrs Campbell',email:'customer@example.test',phone:'07700900123'},rooms:{},lines:{},quotes:{q1:{at:NOW,n:1,byName:'David',lines:[{label:'Flooring',price:300}]}},accepted:{at:NOW,q:'q1',total:300,type:'Collection',byName:'Sam'}},over);
  app.store.setDoc(docPath('jobs/a'),job({salesperson:{name:'David',at:'2026-12-01T09:00:00Z'}}));await app.commands.saleBooked('a');
  assert.equal(sent.length,1);assert.match(sent[0].html,/id="lookingAfterYou"/);assert.match(sent[0].html,/David is looking after you personally at Innovation Flooring Direct\./);assert.match(sent[0].text,/David is looking after you personally at Innovation Flooring Direct\. If you need anything at all, call 0141 952 5200 and ask for David\.$/);
  assert.equal((sent[0].html.match(/id="lookingAfterYou"/g)||[]).length,1);assert.doesNotMatch(sent[0].html+sent[0].text,/Sam\b/,'the person who took the sale later is not the salesperson');
  assert.equal(texts.length,1);assert.match(texts[0].body,/David, Innovation Flooring Direct$/);assert.ok(texts[0].body.length<=160);
  const rec=Object.values(app.store.getDoc('jobs/a').data.msgs).find(m=>m.channel==='email');assert.equal(rec.salesName,'David');assert.doesNotMatch(rec.body,/looking after you/,'the words on the job stay as written; the name is added as it goes');
  app.store.setDoc(docPath('jobs/b'),job({ref:'M-NOTE2',customer:{name:'Mr Hill',email:'hill@example.test',phone:'07700900555'},quotes:{},accepted:{at:NOW,q:'q1',total:300,type:'Collection'}}));await app.commands.saleBooked('b');
  assert.equal(sent.length,2);assert.doesNotMatch(sent[1].html+sent[1].text,/looking after you|lookingAfterYou/i,'nobody is named when the job has no salesperson');assert.match(texts[1].body,/junk folder\. Innovation Flooring Direct$/);
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
