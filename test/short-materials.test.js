'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),N=require('../lib/moved-notice'),{open,docPath}=require('../lib/store');
/* A job that came up short on materials (12 Dec 2026). The customer gets an apology with the new day and no reason and
   no time; the shop sees how often each fitter reports a job short. */
const j={id:'k',ref:'M-B80KH',customer:{name:'Lisa Kennedy',email:'lisa@example.com'}},m={k:'x',short:true,from:'2026-12-12',to:'2026-12-15',what:'Fitting'},now=Date.parse('2026-12-12T15:00:00Z');
test('the apology: wording David chose, the new day, no reason, no time, nothing about paying',()=>{
 const t=N.text(j,m,now);
 assert.match(t,/^Hello Lisa,\n\nI'm sorry we weren't able to finish your floor today, as more materials were needed\. We've treated it as a priority: the materials are sorted and your fitter is booked to come back on Tuesday, 15 December 2026 to finish off\. They'll let you know the time\./);
 assert.doesNotMatch(t,/pay|charge|cost|supplier|cut|fault|\d\s*(am|pm)|first thing/i);assert.match(t,/Reference: M-B80KH/);
 assert.match(N.text(j,m,Date.parse('2026-12-13T10:00:00Z')),/finish your floor on Saturday, 12 December, as/,'a day later it names the day');
 assert.equal(N.subject(j,m),'Finishing your floor · M-B80KH');
 assert.equal(N.sms(j,m),"Hi Lisa, sorry we couldn't finish your floor. Your fitter is booked back on Tue 15 Dec to finish off and will let you know the time. Any questions, call 0141 952 5200. Innovation Flooring Direct");
 const html=N.html(t);assert.match(html,/We will be back to finish your floor/);assert.match(html,/Return visit/);
 /* an ordinary move still reads as before */
 assert.equal(N.subject(j,{...m,short:false}),'Your fitting has moved · M-B80KH');assert.match(N.text(j,{...m,short:false},now),/Your fitting has been moved\./);
});
test('the shop sees how often each fitter reports a job short, from their phone or rung in, and test jobs are left out',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'short-')),st=open(dir);
 try{
  const day=n=>new Date(now-n*86400000).toISOString();
  st.setDoc(docPath('jobs/a'),{ref:'M-A',customer:{name:'A'},backs:{b1:{reason:'short',fitter:'Gary',at:day(2)},b2:{reason:'nobody',fitter:'Gary',at:day(3)}}});
  st.setDoc(docPath('jobs/b'),{ref:'M-B',customer:{name:'B'},fitterWork:{issues:{i1:{reason:'short',byName:'Gary',at:day(10)},i2:{reason:'beading',byName:'Gary',at:day(10)}}}});
  st.setDoc(docPath('jobs/c'),{ref:'M-C',customer:{name:'C'},backs:{b1:{reason:'short',fitter:'Steven',at:day(200)}}});
  st.setDoc(docPath('jobs/t'),{ref:'ZZ-TEST',customer:{name:'ZZ TEST'},backs:{b1:{reason:'short',fitter:'Gary',at:day(1)}}});
  const perf=require('../lib/fitter-performance').make({st,users:()=>[],now:()=>now,mailer:null,broadcast:()=>{}});
  const r=perf.admin({role:'shop'}).shortReports;
  assert.deepEqual(r.map(x=>[x.name,x.days90,x.all]),[['Gary',2,2],['Steven',0,1]]);
  assert.deepEqual(r[0].recent.map(x=>[x.ref,x.how]),[['M-A','Rang the shop'],['M-B','From their phone']]);
  assert.throws(()=>perf.admin({role:'fitter'}),e=>e.status===403,'fitters never see it');
 }finally{st.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('fitters can report a job short on materials from their phone',()=>{assert.equal(require('../lib/fitter-work').reasons.short,'Short on materials (carpet, boxes or accessories)');});
